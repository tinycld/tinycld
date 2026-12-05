package coreserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"filippo.io/age"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"tinycld.org/core/backup"
	"tinycld.org/core/backup/format"
	"tinycld.org/core/backup/repo"
	"tinycld.org/core/shutdown"
)

// minPassphrase is the floor the API enforces on every archive passphrase. An
// age scrypt recipient is only as strong as the phrase behind it, and an archive
// is the whole organization in one file — so the refusal is here, at the edge,
// rather than left to whatever the caller happens to send.
const minPassphrase = 12

const passphraseTooShort = "The passphrase must be at least 12 characters."

// maintenanceMiddlewareID names the handler that answers 503 while a restore is
// in flight. Named so the binding can be asserted and so a later change cannot
// silently register a second copy.
const maintenanceMiddlewareID = "tinycldBackupMaintenance"

// maintenancePriority runs the maintenance check BEFORE PocketBase's own
// loadAuthToken, and therefore before every record CRUD handler. A write that
// got through while a restore was staging would land in a pb_data the next
// process replaces, so the caller would be told it succeeded and the row would
// be gone after the restart. Lower number = earlier.
//
// The offset is the same one oauth/middleware.go's middlewarePriority uses, for
// the same reason — which makes the two a TIE. That is deliberate: they are
// independent and either order is correct. A 503 before the grant check tells a
// token-authenticated caller the server is restoring rather than whether its
// token is good, and a grant check first refuses an invalid token during a
// restore — both are honest answers, and neither lets a write through.
var maintenancePriority = apis.DefaultLoadAuthTokenMiddlewarePriority - 10

type backupBody struct {
	Target     string `json:"target"`
	Stream     bool   `json:"stream"`
	Repository bool   `json:"repository"`
	Passphrase string `json:"passphrase"`
}

// orgBackupsPrefix is the org backup API's route namespace.
//
// NOT "/api/backups": PocketBase already owns that path. apis.NewRouter binds
// its own superuser-only backup API there (a zip of pb_data — a different
// feature with a different audience), including POST /api/backups and
// GET /api/backups/{key}. Registering this API on the same paths makes
// http.ServeMux panic while the router's mux is built, which happens at boot —
// so the collision is not a test artifact, it stops the server starting.
// Unbinding PocketBase's routes was the alternative and is worse: its bundled
// admin UI calls them, so its Backups screen would break.
//
// "org-" says which backup this is: the whole organization, not the pb_data zip.
const orgBackupsPrefix = "/api/org-backups"

// RegisterBackupEndpoints binds the org backup API: the same routes in every
// composition, because every deployment's operator has the same claim on a copy
// of their own data. An embedder that wants to trigger a backup from outside the
// HTTP surface calls the backup package directly.
func RegisterBackupEndpoints(app core.App) {
	// Read at registration rather than per request: an operator who changes it
	// must restart, and a per-request read would let a stray environment write
	// loosen the check mid-flight.
	refreshBackupTargetPolicy()
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		g := e.Router.Group(orgBackupsPrefix)
		g.POST("", func(re *core.RequestEvent) error { return handleBackupCreate(app, re) }).BindFunc(requireAdmin)
		// "/verify" and "/{id}" both match GET /api/org-backups/verify. Go's
		// ServeMux picks the MORE SPECIFIC pattern, not the first registered, so
		// the literal wins wherever it sits in this list.
		g.GET("/verify", func(re *core.RequestEvent) error { return handleBackupVerify(app, re) }).BindFunc(requireAdmin)
		g.GET("/snapshots", func(re *core.RequestEvent) error { return handleSnapshots(app, re) }).BindFunc(requireAdmin)
		g.POST("/repository/test", func(re *core.RequestEvent) error { return handleRepositoryTest(app, re) }).BindFunc(requireAdmin)
		g.POST("/repository/generate-key", handleGenerateKey).BindFunc(requireAdmin)
		g.POST("/restore", func(re *core.RequestEvent) error { return handleRestore(app, re) }).BindFunc(requireOwner)
		g.PATCH("/restore/{id}", handleRestoreSwap).BindFunc(requireOwner)
		g.GET("/{id}", func(re *core.RequestEvent) error { return handleBackupGet(app, re) }).BindFunc(requireAdmin)
		return e.Next()
	})
}

// RegisterBackupBoot wires the two things a boot has to do about backups.
//
// Before the database is opened: swap in data a restore staged before the last
// restart. After bootstrap, in ONE hook: finalize a swapped-in restore, then
// close rows a dead process left running.
//
// FinalizeRestore goes FIRST, defensively. The two cannot collide as they stand
// — the finalize inserts its row already "succeeded" with started = now, and
// MarkInterrupted only rewrites "running" rows started before bootedAt — so the
// order is not load-bearing today and no test can pin it. It is still the right
// order, because either half could change: a finalize that inserted "running"
// first, or a MarkInterrupted that stopped filtering on bootedAt, would close the
// row the finalize had just written and report a restore that worked as
// interrupted. Keep them adjacent and in this order so that change stays safe.
func RegisterBackupBoot(app core.App) {
	bootedAt := time.Now()
	// Bound unconditionally: the hook itself is harmless if nothing ever calls
	// app.NewFilesystem() on this app, and binding must happen before that
	// first filesystem is created.
	backup.BindDeleteHold(app)
	// Every bootstrap arms the lifetime of the app's backup and restore runs
	// once the database is open. A transfer is started from an HTTP handler
	// but outlives it, so its only other bound lifetime is the app's. Without
	// one a target that accepts and never reads holds the transfer goroutine
	// — and the installjob interlock behind it — until the process is killed,
	// so no backup, restore or package install can run again.
	//
	// Every bootstrap rather than once at serve: a restart whose execve fails
	// re-bootstraps the same app in the same process after the terminate hook
	// has stopped it, and arming gives that app a fresh lifetime. A restart that
	// succeeds never comes back to run it.
	app.OnBootstrap().BindFunc(func(e *core.BootstrapEvent) error {
		// Before e.Next(): PocketBase opens the database inside it, and the swap
		// renames pb_data as a whole.
		if err := backup.ApplyPendingRestore(app); err != nil {
			return fmt.Errorf("apply pending restore: %w", err)
		}
		if err := e.Next(); err != nil {
			return err
		}
		backup.Arm(e.App)
		// A snapshot from a run the previous process never finished is dead
		// weight: the archive it fed is gone with the process.
		if err := os.RemoveAll(filepath.Join(backup.LedgerPath(app), "backup-tmp")); err != nil {
			srvLog.Warn("could not clear the backup scratch directory", "err", err)
		}
		// Likewise a spooled upload. runRestore closes its source before phase 6,
		// which removes the spool — but a process killed between the spool and
		// that point leaves the whole organization sitting in a file nothing else
		// will ever read. The restore it belonged to died with the process, so
		// there is never a spool worth keeping across a boot.
		if err := os.RemoveAll(uploadSpoolDir(app)); err != nil {
			srvLog.Warn("could not clear the restore upload spool", "err", err)
		}
		if err := backup.FinalizeRestore(app); err != nil {
			srvLog.Error("could not finalize a restore", "err", err)
		}
		if err := backup.MarkInterrupted(app, bootedAt); err != nil {
			srvLog.Warn("could not close interrupted backup rows", "err", err)
		}
		backup.DrainHeldDeletes(app)
		// Add, not MustAdd: Add replaces an existing job by id rather than
		// erroring, so a second RegisterBackupBoot call against the same app
		// (a test that calls it twice) cannot panic here.
		if err := app.Cron().Add(backup.DrainJobID, "* * * * *", func() { backup.DrainHeldDeletes(app) }); err != nil {
			srvLog.Error("could not schedule the backup hold drain", "err", err)
		}
		return nil
	})
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.Bind(&hook.Handler[*core.RequestEvent]{
			Id:       maintenanceMiddlewareID,
			Priority: maintenancePriority,
			Func:     backup.MaintenanceMiddleware(),
		})
		return e.Next()
	})
	// Before e.Next(): PocketBase closes the database after the last hook, and a
	// run cancelled here still writes its ledger row, notifies administrators
	// and posts its callback through this app. That work must finish while the
	// database is open, or it panics on a closed one as the process exits.
	shutdown.Register(app)
	app.OnTerminate().Bind(&hook.Handler[*core.TerminateEvent]{
		Id:       "tinycldBackupStop",
		Priority: backupStopPriority,
		Func: func(e *core.TerminateEvent) error {
			ctx, cancel := shutdown.Within(app, backupStopBound)
			defer cancel()
			if err := backup.StopAll(ctx, e.App); err != nil {
				srvLog.Warn("closing the app under a backup run that did not stop in time",
					"bound", backupStopBound, "cause", context.Cause(ctx), "err", err)
			}
			return e.Next()
		},
	})
}

// backupStopBound is how long a stop waits for a cancelled run. Every transfer,
// announcement and callback ends at the cancel, so the wait is normally the
// time of a few database writes. What it bounds is the work cancellation cannot
// reach — a snapshot's VACUUM INTO, a restore staging an uploaded archive — so a
// stop is never held hostage by it. The terminate's shared deadline
// (tinycld.org/core/shutdown) can cut it shorter.
const backupStopBound = 8 * time.Second

// backupStopPriority runs the backup stop after every terminate handler at
// the default priority: the background job runners and the tail writes
// among them. Bound at the default priority, it ran first of those (it is
// bound early in the boot), so a run that cancellation cannot reach could
// use the whole shared deadline before them, and the database then closed
// under their writes. A backup run is the cheapest wait to cut: the next boot
// closes the row of an interrupted run (backup.MarkInterrupted), and a
// restore whose staging did not finish leaves no sentinel, so no boot swaps
// it in. A run's terminal work writes its ledger row and notifies
// administrators directly, not through a background job, so a runner that
// has stopped first drops none of it.
const backupStopPriority = 100

// passphraseRecipient refuses a short phrase before anything is attempted.
func passphraseRecipient(p string) (age.Recipient, error) {
	if len(p) < minPassphrase {
		return nil, errors.New(passphraseTooShort)
	}
	return age.NewScryptRecipient(p)
}

// initiatorOf is the users id to record against a run, or "" for a superuser —
// initiated_by is a relation into users, so a PB superuser has no id to file.
func initiatorOf(re *core.RequestEvent) string {
	if re.Auth != nil && re.Auth.Collection().Name == "users" {
		return re.Auth.Id
	}
	return ""
}

func handleBackupCreate(app core.App, re *core.RequestEvent) error {
	var body backupBody
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil {
		return re.BadRequestError("invalid JSON body", err)
	}
	// A repository backup carries no passphrase: the repository, not an age
	// recipient, is what protects the data at rest (PBS encrypts with its own
	// key, or not at all when the operator chose none).
	if body.Repository {
		r, err := openRepository(app)
		if err != nil {
			return re.BadRequestError(err.Error(), nil)
		}
		id, err := backup.Start(app, backup.Request{
			Kind: backup.KindManual, Repo: r, Initiator: initiatorOf(re),
			TargetHost: r.Kind(), Request: re,
		})
		return backupStartError(re, id, err)
	}
	rcpt, err := passphraseRecipient(body.Passphrase)
	if err != nil {
		return re.BadRequestError(err.Error(), nil)
	}
	initiator := initiatorOf(re)
	if body.Stream {
		re.Response.Header().Set("Content-Type", "application/octet-stream")
		re.Response.Header().Set("Content-Disposition", `attachment; filename="tinycld-backup.age"`)
		re.Response.Header().Set("Cache-Control", "no-store")
		re.Response.WriteHeader(http.StatusOK)
		_, err := backup.Run(app, backup.Request{
			Kind: backup.KindManual, Recipient: rcpt,
			Sink: flushingSink{w: re.Response}, Initiator: initiator, Request: re,
		})
		if err != nil {
			// The status line is already sent, so there is no error to return
			// that the client would see as one. It sees a truncated body, and
			// the ledger row says why — which is the same evidence an operator
			// reads for a target-URL run.
			srvLog.Error("a streamed backup failed after its headers were sent", "err", err)
		}
		return nil
	}
	// Anything but http(s) is refused rather than handed to the sink: the sink
	// would try it, fail, and record a run that never had a chance.
	if !httpScheme(body.Target) {
		return re.BadRequestError("The target must be an http(s) URL.", nil)
	}
	if err := checkBackupTarget(body.Target); err != nil {
		return re.BadRequestError(err.Error(), nil)
	}
	id, err := backup.Start(app, backup.Request{
		Kind:      backup.KindManual,
		Recipient: rcpt,
		// NOT re.Request.Context(): Start runs the backup on a goroutine that
		// outlives this handler, and net/http cancels the request context the
		// moment the handler returns — which killed the PUT after its first
		// bytes ("io: read/write on closed pipe"). The app's transfer context
		// ends at the app's stop instead. The streamed branch above is
		// synchronous, so it is the only one that may use the request context.
		Sink:      format.NewPutSink(backup.TransferContext(app), body.Target),
		Initiator: initiator,
		// Only the hostname reaches the ledger: a presigned target URL carries
		// its own credentials in the query string.
		TargetHost: backup.HostOnly(body.Target),
		Request:    re,
	})
	return backupStartError(re, id, err)
}

// backupStartError maps the engine's two refusals onto the statuses a client can
// act on, and everything else onto a 500.
func backupStartError(re *core.RequestEvent, id string, err error) error {
	switch {
	case err == nil:
		return re.JSON(http.StatusAccepted, map[string]string{"id": id})
	case errors.Is(err, backup.ErrBusy):
		return re.JSON(http.StatusConflict, map[string]string{
			"message": "Another backup, restore or package job is running.",
		})
	case errors.Is(err, backup.ErrRateLimit):
		return re.JSON(http.StatusTooManyRequests, map[string]string{
			"message": "The daily limit for manual backups has been reached.",
		})
	default:
		return re.InternalServerError("could not start the backup", err)
	}
}

// flushingSink pushes each chunk to the client rather than waiting for the
// transport's buffer to fill, so a slow walk over a large storage tree still
// streams instead of looking hung.
type flushingSink struct{ w http.ResponseWriter }

func (f flushingSink) Write(p []byte) (int, error) {
	n, err := f.w.Write(p)
	if fl, ok := f.w.(http.Flusher); ok {
		fl.Flush()
	}
	return n, err
}

func (f flushingSink) Close() error { return nil }

func handleBackupGet(app core.App, re *core.RequestEvent) error {
	row, err := app.FindRecordById("backups", re.Request.PathValue("id"))
	if err != nil {
		return re.NotFoundError("backup not found", nil)
	}
	return re.JSON(http.StatusOK, row.PublicExport())
}

func handleBackupVerify(app core.App, re *core.RequestEvent) error {
	rep, err := backup.Verify(app)
	if err != nil {
		return re.InternalServerError("could not verify this deployment's data", err)
	}
	return re.JSON(http.StatusOK, rep)
}

type restoreBody struct {
	Source     string `json:"source"`
	Snapshot   string `json:"snapshot"`
	Passphrase string `json:"passphrase"`
	Force      bool   `json:"force"`
}

// handleRestore takes an archive two ways, and BOTH now run the restore
// asynchronously and answer 202 with the job id. They have to: phase 6 ends the
// process (the rebuilder, or the restart), so a restore run inside the handler
// never gets to write a response and the caller is left with a dropped
// connection and no job id to poll.
//
// An upload IS the request body, which cannot outlive the request — so it is
// spooled to a file under restore/upload first and the restore reads from there.
// Spooling also makes the archive re-readable, which is what lets the upload
// branch keep its 409-on-mismatch contract: CheckManifest reads the manifest off
// the spool file with no side effects, and only then is the 202 sent.
//
// A URL source cannot be pre-checked that way (re-reading it means a second
// transfer), so that branch answers 202 first and a mismatch lands on the ledger
// row instead of the response. That asymmetry is deliberate.
func handleRestore(app core.App, re *core.RequestEvent) error {
	req := backup.RestoreRequest{Initiator: initiatorOf(re), Request: re}
	upload := strings.HasPrefix(re.Request.Header.Get("Content-Type"), "multipart/")
	if upload {
		if err := readUploadedArchive(app, re, &req); err != nil {
			return err
		}
	} else if err := readRemoteArchive(app, re, &req); err != nil {
		return err
	}
	if req.Source == nil && req.Repo == nil {
		return re.BadRequestError("No archive was supplied.", nil)
	}

	if spool, ok := req.Source.(*spooledSource); ok && !req.Force {
		// answered is separate from the error: re.JSON returns nil once it has
		// written the refusal, so a handler that keyed on the error alone would
		// send the 409 and then start the restore anyway.
		if answered, err := checkSpooledManifest(app, re, spool, &req); answered {
			return err
		}
	}

	jobID, err := backup.StartRestore(app, req)
	if err != nil {
		// StartRestore refused before it started the goroutine, so its deferred
		// Source.Close never runs and nothing else would clear the spool.
		if spool, ok := req.Source.(*spooledSource); ok {
			_ = spool.Close()
		}
	}
	var mismatch *backup.MismatchError
	switch {
	case err == nil:
		return re.JSON(http.StatusAccepted, map[string]string{"jobId": jobID})
	case errors.As(err, &mismatch):
		// The diff is the actionable part: it names what this binary would have
		// to gain or drop to run the archive's package set.
		return re.JSON(http.StatusConflict, map[string]any{
			"message": err.Error(), "diff": mismatch.Diff, "jobId": jobID,
		})
	case errors.Is(err, backup.ErrBusy):
		return re.JSON(http.StatusConflict, map[string]string{
			"message": "Another backup, restore or package job is running.",
		})
	default:
		return re.JSON(http.StatusUnprocessableEntity, map[string]string{
			"message": err.Error(), "jobId": jobID,
		})
	}
}

// checkSpooledManifest answers the package-set question before the 202. It
// reports whether it ANSWERED the request, because re.JSON returns nil once the
// refusal is written and the error alone cannot tell the two apart.
//
// On a refusal it removes the spool file itself: StartRestore is never called, so
// nothing else would.
func checkSpooledManifest(app core.App, re *core.RequestEvent, spool *spooledSource, req *backup.RestoreRequest) (bool, error) {
	_, err := backup.CheckManifest(app, spool, req.Identity)
	// The read is rewound whatever the outcome: the restore reads the same file
	// from byte zero.
	if _, serr := spool.Seek(0, io.SeekStart); serr != nil && err == nil {
		err = serr
	}
	var mismatch *backup.MismatchError
	switch {
	case err == nil:
		return false, nil
	case errors.As(err, &mismatch):
		_ = spool.Close()
		return true, re.JSON(http.StatusConflict, map[string]any{
			"message": err.Error(), "diff": mismatch.Diff,
		})
	default:
		_ = spool.Close()
		return true, re.JSON(http.StatusUnprocessableEntity, map[string]string{"message": err.Error()})
	}
}

// spooledSource is an uploaded archive on disk. Close removes the file, so the
// spool is cleared by whoever finishes with it — runRestore's own deferred
// Source.Close on the happy path, and the handler when it refuses before
// starting one.
type spooledSource struct {
	*os.File
	path string
}

func (s *spooledSource) Close() error {
	err := s.File.Close()
	if rerr := os.Remove(s.path); rerr != nil && !os.IsNotExist(rerr) {
		srvLog.Warn("could not remove a spooled restore upload", "path", s.path, "err", rerr)
	}
	return err
}

// uploadSpoolDir is where an uploaded archive waits while its restore reads it.
// Named once, because two places need it: spoolUpload writes into it and the boot
// hook clears it.
func uploadSpoolDir(app core.App) string {
	return filepath.Join(backup.LedgerPath(app), "restore", "upload")
}

// spoolUpload streams a multipart archive part to a file beside the rest of the
// restore's scratch state, so it shares that directory's free-space budget and
// its cleanup.
func spoolUpload(app core.App, part io.Reader) (*spooledSource, error) {
	dir := uploadSpoolDir(app)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(dir, "*.age")
	if err != nil {
		return nil, err
	}
	// CreateTemp opens 0600 already; the chmod is belt and braces against a
	// future change to it, because the file is the whole organization.
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		os.Remove(f.Name())
		return nil, err
	}
	src := &spooledSource{File: f, path: f.Name()}
	if _, err := io.Copy(f, part); err != nil {
		src.Close()
		return nil, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		src.Close()
		return nil, err
	}
	return src, nil
}

// maxPassphraseField bounds what is read from the passphrase form field. A
// passphrase is a phrase; anything longer is a client sending the archive under
// the wrong field name, and reading it all would buffer the whole upload.
const maxPassphraseField = 1024

// readUploadedArchive walks the multipart stream to the file part. The fields
// must arrive BEFORE it — the CLI writes them in that order — so the archive is
// streamed to a spool file rather than buffered in memory.
func readUploadedArchive(app core.App, re *core.RequestEvent, req *backup.RestoreRequest) error {
	mr, err := re.Request.MultipartReader()
	if err != nil {
		return re.BadRequestError("invalid multipart body", err)
	}
	var passphrase string
	seenPassphrase := false
	for {
		part, err := mr.NextPart()
		if err != nil {
			return re.BadRequestError("the archive part is missing", err)
		}
		switch part.FormName() {
		case "passphrase":
			// One byte over the cap is read so a too-long value is REFUSED rather
			// than silently truncated to a different passphrase, which would fail
			// to decrypt with a message about the archive instead of the field.
			raw, err := io.ReadAll(io.LimitReader(part, maxPassphraseField+1))
			if err != nil {
				return re.BadRequestError("could not read the passphrase", err)
			}
			if len(raw) > maxPassphraseField {
				return re.BadRequestError("The passphrase is too long.", nil)
			}
			passphrase, seenPassphrase = string(raw), true
			continue
		case "force":
			// The VALUE decides, not the field's presence. Force skips the
			// package-set check and the rebuild — "this binary, that data" — so
			// a client sending force=false must not get it.
			raw, err := io.ReadAll(io.LimitReader(part, maxPassphraseField))
			if err != nil {
				return re.BadRequestError("could not read the force flag", err)
			}
			req.Force = isTruthyFormValue(string(raw))
			continue
		case "archive":
			// "No passphrase yet" and "too short" are different mistakes: the
			// first means the parts arrived in the wrong order (the archive must
			// come last so it can be streamed), the second is a bad value. One
			// message for both sends a client hunting the wrong problem.
			if !seenPassphrase {
				return re.BadRequestError(
					"The passphrase field must come before the archive part.", nil)
			}
			if len(passphrase) < minPassphrase {
				return re.BadRequestError(passphraseTooShort, nil)
			}
			identity, err := age.NewScryptIdentity(passphrase)
			if err != nil {
				return re.BadRequestError("invalid passphrase", err)
			}
			req.Identity = identity
			// The upload is spooled here, inside the handler, because the part is
			// only readable while the request is: the restore runs on a goroutine
			// that outlives it.
			spool, err := spoolUpload(app, part)
			if err != nil {
				return re.InternalServerError("could not spool the uploaded archive", err)
			}
			req.Source = spool
			// Not a hostname: an upload has no origin this deployment can name.
			req.SourceHost = "upload"
			return nil
		default:
			continue
		}
	}
}

// isTruthyFormValue reads a multipart flag the way an HTML form and a CLI both
// spell "yes". Anything else — including "0" and "false" — is no.
func isTruthyFormValue(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func readRemoteArchive(app core.App, re *core.RequestEvent, req *backup.RestoreRequest) error {
	var body restoreBody
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil {
		return re.BadRequestError("invalid JSON body", err)
	}
	if body.Source != "" && body.Snapshot != "" {
		return re.BadRequestError("Only one of source or snapshot may be given.", nil)
	}
	// A repository snapshot needs no passphrase: the repository is opened with
	// this deployment's own configured credentials, not a caller-supplied one.
	if body.Snapshot != "" {
		r, err := openRepository(app)
		if err != nil {
			return re.BadRequestError(err.Error(), nil)
		}
		req.Repo, req.Ref, req.Force = r, repo.Ref(body.Snapshot), body.Force
		req.SourceHost = r.Kind()
		return nil
	}
	if len(body.Passphrase) < minPassphrase {
		return re.BadRequestError(passphraseTooShort, nil)
	}
	identity, err := age.NewScryptIdentity(body.Passphrase)
	if err != nil {
		return re.BadRequestError("invalid passphrase", err)
	}
	if !httpScheme(body.Source) {
		return re.BadRequestError("The source must be an http(s) URL.", nil)
	}
	if err := checkBackupTarget(body.Source); err != nil {
		return re.BadRequestError(err.Error(), nil)
	}
	// The source is registered for a URL swap, so an expiring presigned link can
	// be replaced mid-transfer instead of restarting from zero.
	//
	// The app's transfer context for the same reason the backup sink uses it:
	// the URL branch of handleRestore calls StartRestore, which reads the
	// archive on a goroutine after this handler has returned and its context
	// is cancelled.
	src := format.NewRangeSource(backup.TransferContext(app), body.Source)
	req.Identity, req.Source, req.Ranged = identity, src, src
	req.Force, req.SourceHost = body.Force, backup.HostOnly(body.Source)
	return nil
}

// handleRestoreSwap hands a waiting restore a fresh URL for the same object. A
// presigned URL can expire mid-transfer on a large archive, and re-downloading
// from zero can cost more than the whole restore.
func handleRestoreSwap(re *core.RequestEvent) error {
	var body struct {
		Source string `json:"source"`
	}
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil || body.Source == "" {
		return re.BadRequestError("A source URL is required.", err)
	}
	if !httpScheme(body.Source) {
		return re.BadRequestError("The source must be an http(s) URL.", nil)
	}
	if err := checkBackupTarget(body.Source); err != nil {
		return re.BadRequestError(err.Error(), nil)
	}
	err := backup.SwapSource(re.App, re.Request.PathValue("id"), body.Source)
	switch {
	case err == nil:
		return re.NoContent(http.StatusNoContent)
	case errors.Is(err, backup.ErrNotWaiting):
		return re.NotFoundError("No restore is waiting for a source.", nil)
	default:
		// Anything else is this deployment's fault, not the caller's; a 404 here
		// would send an operator looking for a job that does exist.
		return re.InternalServerError("could not hand the restore a new source", err)
	}
}
