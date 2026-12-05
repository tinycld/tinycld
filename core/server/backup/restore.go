package backup

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"filippo.io/age"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/appstate"
	"tinycld.org/core/audit"
	"tinycld.org/core/background"
	"tinycld.org/core/backup/archive"
	"tinycld.org/core/backup/arm"
	"tinycld.org/core/backup/format"
	"tinycld.org/core/backup/repo"
	"tinycld.org/core/installjob"
	"tinycld.org/core/notify"
	"tinycld.org/core/readonly"
)

// Rebuilder turns an archive's lockfile into a binary that carries exactly that
// package set, and asks for this process to be replaced by one running it. A
// deployment that cannot rebuild itself registers nothing, and a restore of a
// different package set is refused instead.
//
// job is the interlock claim the restore is already holding, handed over rather
// than released and re-taken. The restore has by this point spent a pre-restore
// backup and staged the whole archive; releasing first left a window in which an
// install could claim the interlock and the rebuilder would get ErrBusy, throwing
// all of that away. From the call onward the rebuilder OWNS the job and is
// responsible for releasing it: on error it must release before returning.
//
// A rebuilder that succeeds ends in one of three ways, and releases the job
// in each one that returns:
//   - ErrRestartUnderway: a supervisor will stop this process later.
//   - It never returns: without a supervisor the process exits at once.
//   - nil: it built and activated the binary, but nothing will restart this
//     process (a dev-mode server). The staged restore is then still
//     unapplied, and runRestore records that a restart is owed.
type Rebuilder func(ctx context.Context, job *installjob.Job, lockfile format.Lockfile) error

// ErrRestartUnderway is what a Rebuilder returns when it succeeded and the
// process will be stopped and replaced later rather than ending now. It is
// not a failure: the restore stays behind the maintenance 503 until this
// process is gone, as it does while any restart is on its way.
var ErrRestartUnderway = errors.New("backup: restart under way")

// restoreState is one app's restore seams and the restore it has in flight.
// Each app restores its own data, so nothing here is shared between apps.
type restoreState struct {
	mu        sync.Mutex
	rebuilder Rebuilder
	// restartFn asks for this app's process to be replaced by one that boots
	// onto the staged data: a supervisor drains it later, or, without one, it
	// exits at once. It is a seam rather than a direct call so the package's
	// own tests can observe the request instead of killing the test binary.
	//
	// It REPORTS whether it will restart. A composition that cannot be
	// replaced — a dev-mode server, which has nothing to relaunch it — must
	// say so, because the restore's own state depends on the answer: a
	// restore that returns believing the process is on its way out leaves
	// `restoring` set, and every request after it meets the maintenance 503
	// with nothing coming to clear it.
	restartFn func() bool
	restarted bool
	// waiting holds the remote sources of this app's restores, by job id, so
	// SwapSource can hand one a fresh URL.
	waiting map[string]*format.RangeSource

	// restoring is true from the moment a restore is armed until the app's
	// process ends. Anything that writes to the app's live database has to
	// stand down once it is set: the staged copy is what the next process
	// boots on, so a write landing in pb_data after the archive was staged is
	// silently discarded.
	restoring atomic.Bool
}

var restoreKey = appstate.NewKey[*restoreState]("backup.restore")

func restoreOf(app core.App) *restoreState {
	return restoreKey.GetOrInit(app, func() *restoreState {
		return &restoreState{
			restartFn: func() bool { return true },
			waiting:   map[string]*format.RangeSource{},
		}
	})
}

// RegisterRebuilder names app's rebuilder. The last caller for an app wins.
func RegisterRebuilder(app core.App, fn Rebuilder) {
	s := restoreOf(app)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rebuilder = fn
}

func rebuilderFor(app core.App) Rebuilder {
	s := restoreOf(app)
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rebuilder
}

// HasRebuilder reports whether app can rebuild itself onto an archive's
// package set.
func HasRebuilder(app core.App) bool { return rebuilderFor(app) != nil }

// SetRestart names the function that asks for app's process to be replaced.
// It returns false when it will NOT restart, so the restore can leave the
// deployment serving instead of waiting behind the 503 forever.
func SetRestart(app core.App, fn func() (restarted bool)) {
	if fn == nil {
		fn = func() bool { return true }
	}
	s := restoreOf(app)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.restartFn = fn
}

// requestRestart reports whether app's process is on its way out. A function
// that returns normally AND said true is a composition whose restart is
// asynchronous; one that returns false has declined.
func requestRestart(app core.App) bool {
	s := restoreOf(app)
	s.mu.Lock()
	fn := s.restartFn
	s.restarted = true
	s.mu.Unlock()
	return fn()
}

func restartRequested(app core.App) bool {
	s := restoreOf(app)
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.restarted
}

// Restoring reports whether app has armed a restore and is on its way out.
func Restoring(app core.App) bool { return restoreOf(app).restoring.Load() }

func setRestoring(app core.App, on bool) { restoreOf(app).restoring.Store(on) }

var ErrNotWaiting = errors.New("backup: no restore is waiting for a source")

// registerWaiting files src under app's restore jobID for SwapSource, and
// returns what takes it out again.
func registerWaiting(app core.App, jobID string, src *format.RangeSource) (stop func()) {
	s := restoreOf(app)
	s.mu.Lock()
	s.waiting[jobID] = src
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		delete(s.waiting, jobID)
		s.mu.Unlock()
	}
}

// SwapSource gives app's waiting restore a fresh URL for the same object. A
// presigned URL can expire mid-transfer on a large archive, and
// re-downloading from zero can cost more than the whole restore.
func SwapSource(app core.App, jobID, url string) error {
	s := restoreOf(app)
	s.mu.Lock()
	src, ok := s.waiting[jobID]
	s.mu.Unlock()
	if !ok {
		return ErrNotWaiting
	}
	src.SwapURL(url)
	return nil
}

// Source is an archive being read. A local upload is a request body; a remote
// one is a *format.RangeSource, which can also be handed a fresh URL mid-read.
type Source interface {
	io.Reader
	Close() error
}

type RestoreRequest struct {
	Source Source
	// Ranged is the same object as Source when the archive comes from a URL. It
	// is what makes SwapSource possible, so it is separate from Source rather
	// than type-asserted: a caller that does not want a swap does not set it.
	Ranged     *format.RangeSource
	Identity   age.Identity
	Force      bool
	Initiator  string
	Request    *core.RequestEvent
	SourceHost string
	// Repo and Ref restore a snapshot from a repository instead of reading an
	// archive stream. Source, Ranged and Identity are then unused.
	Repo repo.Repository
	Ref  repo.Ref
}

// StartRestore inserts the ledger row and restores on a goroutine, so an HTTP
// caller gets an id rather than holding a connection open for the transfer.
//
// Like Start, the restore is tracked against app so StopAll can hold the app
// open until its last write.
func StartRestore(app core.App, req RestoreRequest) (string, error) {
	finished, err := trackRun(app)
	if err != nil {
		return "", err
	}
	row, job, err := beginRestore(app, req)
	if err != nil {
		finished()
		return "", err
	}
	go func() {
		defer finished()
		_ = runRestore(app, req, row, job)
	}()
	return row.Id, nil
}

// Restore is StartRestore without the goroutine: it returns once the archive is
// staged and the rebuild or restart has been asked for.
//
// No HTTP handler may use it. Phase 6 can end the process at once (a restart
// without a supervisor exits), so a handler that ran a restore synchronously
// might never write its response: the caller would see a
// dropped connection and no job id to poll, which is the only thing that survives
// the restart. It is here for callers that ARE the process's last act — the
// package's own tests, which stub the restart seam, and an embedder driving a
// restore from outside the HTTP surface.
func Restore(app core.App, req RestoreRequest) (string, error) {
	finished, err := trackRun(app)
	if err != nil {
		return "", err
	}
	defer finished()
	row, job, err := beginRestore(app, req)
	if err != nil {
		return "", err
	}
	return row.Id, runRestore(app, req, row, job)
}

// beginRestore refuses before it writes: a restore turned away by the interlock
// leaves no ledger row, because nothing was attempted.
func beginRestore(app core.App, req RestoreRequest) (*core.Record, *installjob.Job, error) {
	job := installjob.New("restore", "", "")
	if _, ok := installjob.Claim(app, job); !ok {
		return nil, nil, ErrBusy
	}
	targetHost := req.SourceHost
	if req.Repo != nil && targetHost == "" {
		targetHost = req.Repo.Kind()
	}
	row := newRow(app, KindRestore, req.Initiator, targetHost)
	if req.Repo != nil {
		row.Set("repository", req.Repo.Kind())
	}
	if err := app.Save(row); err != nil {
		installjob.Release(job)
		return nil, nil, err
	}
	job.ID = row.Id
	return row, job, nil
}

func runRestore(app core.App, req RestoreRequest, row *core.Record, job *installjob.Job) (err error) {
	id := row.Id
	// The interlock changes hands twice: the pre-restore backup claims it itself,
	// and phase 6 hands it to the rebuilder. released tracks whether THIS
	// function still owes a release, so the unwind can neither release twice nor
	// take the claim back from the rebuilder.
	released := false
	release := func() {
		if !released {
			installjob.Release(job)
			released = true
		}
	}
	defer release()

	// The source is closed the same guarded way as the interlock, and for a
	// harder reason: phase 6 leads to the end of the process. A rebuilder that
	// succeeds either never returns (requestRestart exits) or returns
	// ErrRestartUnderway while a supervisor stops this process at a moment of
	// its choosing, so a deferred close alone cannot be relied on to run. An
	// uploaded archive's Close is what removes its spool file, so the spool
	// leaked on every restore that worked — the whole organization, left in
	// restore/upload, for good.
	//
	// Closing early is safe because the archive has already been staged into
	// pending/ by then. The boot swap reads the staged copy; nothing after
	// phase 5 reads the source again.
	sourceClosed := false
	closeSource := func() {
		if sourceClosed {
			return
		}
		sourceClosed = true
		if req.Source == nil {
			return
		}
		if cerr := req.Source.Close(); cerr != nil {
			log.Warn("could not close a restore source", "id", id, "err", cerr)
		}
	}
	defer closeSource()

	// manifest is a pointer so "never read" stays distinguishable from "read and
	// empty": a zero-valued manifest in the ledger reads as a real archive of
	// nothing.
	var manifest *format.Manifest
	// Named-return err: this closure is the single place a failed restore is
	// unwound, whichever return — or panic — got here. It is deferred before any
	// work, so nothing in the body can escape it.
	defer func() {
		// A panic leaves err nil, which reads as a restore that worked and left
		// the row "running" and a marker armed over whatever was half staged.
		// Turning it into the error routes it through the same unwind as any
		// failure: disarm, discard the staging, close the row, announce. It is
		// not re-panicked, because a crashed process can do none of that.
		if p := recover(); p != nil {
			err = fmt.Errorf("restore: panic: %v", p)
			log.Error("restore panicked", "id", id, "panic", p, "stack", string(debug.Stack()))
		}
		if err == nil {
			// The row stays "running" on purpose. Only the restored process can
			// say the restore worked, because only it boots on the staged data.
			return
		}
		log.Error("restore failed", "id", id, "err", err)
		setRestoring(app, false)
		if rerr := os.RemoveAll(pendingDir(app, id)); rerr != nil {
			log.Warn("could not remove a staged restore", "id", id, "err", rerr)
		}
		// The armed marker goes, the pre-restore backup stays: the archive that
		// failed is worthless, but the copy of what this organization had a
		// moment ago is the only way back if anything did get disturbed.
		if rerr := os.Remove(armedPath(app)); rerr != nil && !os.IsNotExist(rerr) {
			log.Warn("could not disarm a failed restore", "id", id, "err", rerr)
		}
		errMsg := err.Error()
		survive(id, "finalize", func() {
			if ferr := finishRow(app, row, "failed", repo.PutResult{}, errMsg, manifest, row.GetString("repository")); ferr != nil {
				log.Error("could not finalize restore row", "id", id, "err", ferr)
			}
		})
		// Failure is the only outcome this process can announce. Success is
		// announced by the post-boot finalizer, because a restore that worked
		// ends by replacing the process that ran it.
		ctx, cancel := context.WithCancel(TransferContext(app))
		defer cancel()
		survive(id, "announce", func() { announceRestore(ctx, app, req, row, false, errMsg) })
	}()

	if aerr := audit.Log(app, "restore.started", "backup", id, "restore", req.Request, nil); aerr != nil {
		log.Warn("could not audit the start of a restore", "id", id, "err", aerr)
	}

	// A remote source can expire at any point, including while phase 1 is still
	// reading the manifest, so it is registered for a swap before the first byte
	// is read rather than at phase 5. Registering it later would mean an
	// operator's fresh URL is refused as ErrNotWaiting for exactly the part of
	// the transfer that has not stalled yet.
	if req.Ranged != nil {
		defer registerWaiting(app, id, req.Ranged)()
		// Deferred after the terminal defer above, so it runs BEFORE it: a
		// watcher still running could otherwise save "waiting_for_source" over
		// the row the restore just finalized.
		watcher := newExpiryWatcher(app, row, req.Ranged)
		defer watcher.stop()
	}

	// Phase 1: the manifest only. Nothing is decided, and nothing is written,
	// until this deployment knows what it is being asked to become.
	var reader *format.Reader
	var read format.Manifest
	// A repository read has no progress this function can see, so its stall
	// deadline is the repository's own; what the restore adds is that a shutdown
	// reaches it, since a stuck read keeps the interlock and, from phase 4 on,
	// keeps `restoring` set.
	repoCtx, cancelRepo := context.WithCancel(TransferContext(app))
	defer cancelRepo()
	if req.Repo != nil {
		read, err = req.Repo.Manifest(repoCtx, req.Ref)
		if err != nil {
			return err
		}
	} else {
		reader, err = format.NewReader(req.Source, req.Identity)
		if err != nil {
			return err
		}
		defer reader.Close()
		read, err = reader.ReadManifest()
		if err != nil {
			return err
		}
	}
	manifest = &read
	row.Set("manifest", read)
	if err = app.Save(row); err != nil {
		return err
	}

	// Phase 2: can this deployment run that package set? A refusal here has
	// written nothing to disk, which is what makes it safe to refuse late.
	if !HasRebuilder(app) && !req.Force {
		installed, ierr := installedPackages(app)
		if ierr != nil {
			return ierr
		}
		if d := compareEmbedded(read, installed); !d.Empty() {
			return &MismatchError{Diff: d}
		}
	}

	// Phase 3 starts by clearing what the LAST failed restore kept. Both the
	// pre-restore copy and the rolled-back pb_data are kept on failure by design
	// — they are the only way back — but nothing removed them, so a deployment
	// that had three failed restores carried three whole copies of itself
	// forever. The rule is one generation: the copies from the most recent failed
	// restore live until the next restore starts.
	sweepSafetyCopies(app, id)

	// The peak this restore will hold on disk: the archive's own bytes staged,
	// plus a pre-restore copy of the live database, plus the space the swap needs
	// to keep the previous pb_data beside the restored one. Refused here rather
	// than in the middle of staging, where a full disk leaves a half-written
	// staging tree and a live database already copied.
	staged := read.Counts.Bytes
	if err = requireFreeSpace(restoreDir(app), staged+staged+liveDatabaseBytes(app)); err != nil {
		return err
	}

	// The pre-restore safety copy, keyed to a throwaway identity the owner reads
	// off the row. The identity lives only in the row's metadata, so it is never
	// logged and never leaves the database.
	preID, err := age.GenerateX25519Identity()
	if err != nil {
		return err
	}
	prePath := preBackupPath(app, id)
	if err = os.MkdirAll(filepath.Dir(prePath), 0o700); err != nil {
		return err
	}
	preFile, err := os.Create(prePath)
	if err != nil {
		return err
	}
	release() // the pre-restore backup claims the interlock itself
	if _, err = Run(app, Request{Kind: KindPreRestore, Recipient: preID.Recipient(), Sink: preFile}); err != nil {
		// A pre-restore backup that failed is not a safety copy, and the failure
		// path below keeps whatever is at this path. Leaving the partial file
		// there would offer an operator a way back that cannot be read.
		if rerr := os.Remove(prePath); rerr != nil && !os.IsNotExist(rerr) {
			log.Warn("could not remove a failed pre-restore backup", "id", id, "err", rerr)
		}
		return fmt.Errorf("pre-restore backup: %w", err)
	}
	if _, ok := installjob.Claim(app, job); !ok {
		return ErrBusy
	}
	released = false
	row.Set("metadata", mergeMeta(row, map[string]any{
		"pre_restore_identity": preID.String(),
		"pre_restore_path":     prePath,
	}))
	if err = app.Save(row); err != nil {
		return err
	}

	// Phase 4: arm. From here the process is on its way out, and the marker is
	// what tells whoever boots next that there is staged data to swap in.
	//
	// The marker is written BEFORE the archive is staged, so it can name a
	// pending directory that is empty or half-written: a process killed during
	// phase 5 leaves exactly that. The boot swap must therefore never trust the
	// marker alone. What it confirms is the .staged sentinel phase 5 writes last,
	// or an existing previous/<id> showing the swap already began — NOT
	// pending/<id>/data.db, whose absence means "never staged" before the swap
	// starts and "already moved in" after it.
	pending := pendingDir(app, id)
	if err = os.MkdirAll(pending, 0o700); err != nil {
		return err
	}
	if err = arm.WriteMarker(restoreDir(app), armed{ID: id, Pending: pending, Pre: prePath, Manifest: read}); err != nil {
		return err
	}
	setRestoring(app, true)

	// Phase 5: the rest of the snapshot, staged and verified before anything is
	// asked to boot on it.
	if req.Repo != nil {
		// MarkStaged checks the staged database's row counts against the
		// manifest read in phase 1. Fetch does not re-read or compare the
		// manifest itself; this check is what catches a staged copy that does
		// not match it. An archive stream cannot do the same (see below).
		if err = req.Repo.Fetch(repoCtx, req.Ref, pending); err != nil {
			return err
		}
		if err = arm.MarkStaged(pending, &read); err != nil {
			return err
		}
	} else {
		if err = archive.Stage(reader, pending); err != nil {
			return err
		}
		// The sentinel is the boot swap's only sound evidence that staging finished.
		// It cannot infer that from the members themselves: once the swap starts
		// moving them into pb_data, a staged member's absence from pending means the
		// opposite of what it means before the swap starts. counts is nil: the
		// manifest's counts were read from the source archive, not this staged copy,
		// so they cannot be compared exactly (see manifestcheck.go for that check).
		if err = arm.MarkStaged(pending, nil); err != nil {
			return err
		}
	}
	row.Set("status", "running")
	if err = app.Save(row); err != nil {
		return err
	}

	// Phase 6: rebuild, or restart onto the package set this binary already has.
	// Force skips the rebuild too: it is the operator saying "this binary, that
	// data", and a rebuild would silently overrule them.
	//
	// The source goes FIRST, before anything that can end the process. See
	// closeSource above: the deferred call cannot be relied on past this point.
	closeSource()
	fn := rebuilderFor(app)
	if fn != nil && !req.Force {
		// The claim is handed over, NOT released: see Rebuilder. released is set
		// first so the success path — where the rebuilder never returns, or
		// returns ErrRestartUnderway while this process waits to be stopped —
		// cannot have this function's deferred release take the claim back from
		// it.
		released = true
		rerr := fn(context.Background(), job, read.Lockfile)
		if errors.Is(rerr, ErrRestartUnderway) {
			return nil
		}
		if rerr != nil {
			// A rebuilder that failed is expected to have released the job, but
			// the interlock is the app's only one: if it did not, nothing else could
			// ever run again. Release compares identity before clearing, so this
			// cannot evict a different holder, and a double release is a no-op.
			installjob.Release(job)
			return rerr
		}
		// A rebuilder that SUCCEEDED either never returns (the process exits) or
		// returns ErrRestartUnderway, handled above. Reaching this line therefore
		// means it built the binary and then found nothing would restart — a
		// dev-mode server, whose requestRestart is a no-op. The
		// staged restore is as unapplied as on the no-rebuild path below, and for
		// the same reason, so it is recorded the same way.
		restartSkipped(app, row)
		return nil
	}
	if requestRestart(app) {
		return nil
	}
	restartSkipped(app, row)
	return nil
}

// restartSkipped records a restore that is staged and armed but that nothing is
// going to apply, because nothing will end this process.
//
// Leaving `restoring` set would put every request behind the maintenance 503 with
// nothing coming to clear it — the whole deployment wedged behind a restore that
// cannot complete. So this process goes back to serving its CURRENT data, and the
// row says what is still owed. The staged data and the armed marker stay put for
// whenever the operator does restart.
func restartSkipped(app core.App, row *core.Record) {
	log.Error("a restore is staged but nothing will restart this process; "+
		"restart the server manually to apply the restore", "id", row.Id)
	setRestoring(app, false)
	row.Set("metadata", mergeMeta(row, map[string]any{"awaiting_restart": true}))
	if err := app.Save(row); err != nil {
		log.Error("could not record that a restore is awaiting a restart", "id", row.Id, "err", err)
	}
}

// expiryWatcher reports a stalled remote source on the ledger row, so an
// operator watching the panel can tell "the URL expired, paste a fresh one"
// apart from "this restore is stuck". It owns its goroutine's lifetime rather
// than reading the row's status to decide when to stop: the row is saved from
// the restore's own goroutine, and a watcher reading it would race.
type expiryWatcher struct {
	stopCh chan struct{}
	done   chan struct{}
}

const (
	expiryPollInterval = 500 * time.Millisecond
	// Four quiet polls before the row is flipped: a transfer can pause for a
	// moment without the URL having expired, and a panel that flickers
	// "waiting for source" teaches operators to ignore it.
	expiryStallPolls = 4
)

// stallSource is what the watcher reads of a restore's ranged source.
type stallSource interface {
	Offset() int64
	Blocked() bool
}

// expiryTickForTesting reports that the watcher's ticker fired. Only the
// package's own tests set it, before the watcher starts.
var expiryTickForTesting func()

func newExpiryWatcher(app core.App, row *core.Record, src stallSource) *expiryWatcher {
	w := &expiryWatcher{stopCh: make(chan struct{}), done: make(chan struct{})}
	// The watcher never touches row: saving it from here would race the restore
	// goroutine's own saves. It writes through a fresh read of the same id.
	id := row.Id
	go func() {
		defer close(w.done)
		defer background.Recover(app, "backup", "restore expiry watcher")
		t := time.NewTicker(expiryPollInterval)
		defer t.Stop()
		last := src.Offset()
		stalled := 0
		// waiting is the state the source is in; shown is the state last
		// written to the row.
		waiting, shown := false, false
		for {
			select {
			case <-w.stopCh:
				return
			case <-t.C:
			}
			if expiryTickForTesting != nil {
				expiryTickForTesting()
			}
			cur := src.Offset()
			if cur != last {
				stalled = 0
				waiting = false
			} else {
				stalled++
			}
			last = cur
			if !waiting && stalled >= expiryStallPolls && src.Blocked() {
				waiting = true
			}
			// While read-only the write is skipped and shown stays behind,
			// so the first tick after the mode ends writes the state then.
			if waiting == shown || readonly.Active(app) {
				continue
			}
			shown = waiting
			if waiting {
				setRestoreStatus(app, id, "waiting_for_source", map[string]any{"resume_offset": cur})
			} else {
				setRestoreStatus(app, id, "running", nil)
			}
		}
	}()
	return w
}

func (w *expiryWatcher) stop() {
	close(w.stopCh)
	<-w.done
}

// setRestoreStatus moves a restore's row between running and waiting_for_source
// without holding the record the restore goroutine is saving.
func setRestoreStatus(app core.App, id, status string, extra map[string]any) {
	row, err := app.FindRecordById(collection, id)
	if err != nil {
		log.Warn("could not read a restore row to report its source state", "id", id, "err", err)
		return
	}
	// A row that already reached a terminal status is not moved back: the
	// restore has ended and the watcher is only a moment behind it.
	if s := row.GetString("status"); s != "running" && s != "waiting_for_source" {
		return
	}
	row.Set("status", status)
	if len(extra) > 0 {
		row.Set("metadata", mergeMeta(row, extra))
	}
	if err := app.Save(row); err != nil {
		log.Warn("could not record a restore's source state", "id", id, "err", err)
	}
}

// mergeMeta keeps whatever is already in the metadata column. The pre-restore
// identity lives there, and overwriting the map would lose the only copy.
func mergeMeta(row *core.Record, extra map[string]any) map[string]any {
	out := map[string]any{}
	existing := map[string]any{}
	if err := row.UnmarshalJSONField("metadata", &existing); err != nil {
		log.Warn("could not read a restore row's metadata", "id", row.Id, "err", err)
	}
	for k, v := range existing {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

// announceRestore tells the people who can act, and records the outcome. Neither
// failure fails the restore: by the time this runs the decision is already made.
//
// Only the failure branch is reachable from this file. A restore that got as far
// as arming ends by replacing the process, so this process is never the one that
// can say it worked — the post-boot finalizer calls this with ok=true once it has
// booted on the staged data.
func announceRestore(ctx context.Context, app core.App, req RestoreRequest, row *core.Record, ok bool, errMsg string) {
	typ, title, body, action := "core.restore.succeeded", "Restore completed",
		"This organization was restored from a backup.", "restore.succeeded"
	if !ok {
		typ, title, body, action = "core.restore.failed", "Restore failed",
			"Restoring from a backup failed: "+errMsg, "restore.failed"
	}
	if _, err := notify.AdministratorsContext(ctx, app, notify.NotifyParams{
		Type: typ, Package: "core", Title: title, Body: body, URL: "/settings/backups",
	}); err != nil {
		log.Warn("could not notify administrators about a restore", "err", err)
	}
	meta := map[string]any{}
	if host := row.GetString("target_host"); host != "" {
		meta["source_host"] = host
	}
	if err := audit.Log(app, action, "backup", row.Id, "restore", req.Request, meta); err != nil {
		log.Warn("could not audit a restore", "err", err)
	}
}

// sweepSafetyCopies removes every safety copy except the ones this restore is
// about to create. Both kinds are kept on failure on purpose, so the sweep is at
// the START of the next restore rather than at the end of the failed one: until
// an operator asks for another restore, the copy from the last failure is the
// only way back.
//
// It never fails a restore. A copy that will not go is dead weight; refusing to
// restore over it would be worse.
func sweepSafetyCopies(app core.App, keepID string) {
	for _, group := range []struct{ dir, what string }{
		{filepath.Join(restoreDir(app), "pre"), "pre-restore backup"},
		{filepath.Join(restoreDir(app), "failed"), "rolled-back copy of pb_data"},
	} {
		entries, err := os.ReadDir(group.dir)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			log.Warn("could not list old safety copies", "dir", group.dir, "err", err)
			continue
		}
		for _, e := range entries {
			// keepID cannot be in there yet — the row was inserted moments ago —
			// but comparing is what makes a re-entry of this function harmless.
			if e.Name() == keepID || e.Name() == keepID+".age" {
				continue
			}
			path := filepath.Join(group.dir, e.Name())
			if rerr := os.RemoveAll(path); rerr != nil {
				log.Warn("could not remove an old safety copy", "path", path, "err", rerr)
				continue
			}
			log.Info("removed a safety copy from an earlier failed restore",
				"what", group.what, "path", path)
		}
	}
}
