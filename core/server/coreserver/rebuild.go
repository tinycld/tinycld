package coreserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/dbx"

	"tinycld.org/core/installjob"
	"tinycld.org/core/pkgbuild"
)

// buildsToKeep is how many recent build dirs the prune step retains beyond
// the current one and the rollback target. An adopted image build is a full
// copy (about 2 GB), not hardlinks into the pnpm store, so keep few.
const buildsToKeep = 1

// Progress milestones for the /admin progress bar, in the order a rebuild hits
// them. The assemble + build-pipeline bands (5..88) are owned by pkgbuild and
// aliased here; the DB + activation phases own the host tail above pkgbuild's
// ceiling. Keeping one scale (rather than scattered magic numbers) makes the
// bar monotonic across all four rebuild paths.
const (
	progAssembleStart = pkgbuild.ProgAssembleStart
	progAssembleEnd   = pkgbuild.ProgAssembleEnd
	progPnpmInstall   = pkgbuild.ProgPnpmInstall
	progGoBuild       = pkgbuild.ProgGoBuild
	progExpoWeb       = pkgbuild.ProgExpoWeb
	progStageRelease  = pkgbuild.ProgStageRelease
	progNativeStart   = pkgbuild.ProgNativeStart
	progNativeEnd     = pkgbuild.ProgNativeEnd
	progBackupDB      = 90
	progSyncMig       = 93
	progActivate      = 96
	progCommit        = 98
	// The final milestone: the new build is fully assembled and recorded, and the
	// only thing left is the relaunch onto it. Emitting 100 here lets the bar
	// read "done" before this process stops and the stream drops; the durable
	// job-status poll then confirms success across the relaunch.
	progRestart = 100
)

// rebuildDeps holds the orchestrator's steps as injectable functions so the
// control flow (ordering, failure handling, rollback) is unit-testable without
// running a real build.
type rebuildDeps struct {
	// run ties the job to the app's lifetime: its ctx ends at the terminate,
	// and it marks where the database tail starts. Optional (nil-safe) for
	// orchestrator tests: nil is a run nothing stops.
	run *jobRun
	// app is the app whose writes pause from the backup on, under a
	// supervisor. Optional for unsupervised orchestrator tests, where
	// pauseWritesForBackup does not read it.
	app      core.App
	assemble func(m RebuildManifest, buildDir string) error
	// verifyCompat re-checks peerVersions from the manifests assemble actually
	// fetched into the build dir. The pre-flight gates read only the INSTALLED
	// manifests, so a target version that tightens its own requirements is
	// invisible to them — this is the authoritative check. Runs after assemble,
	// before the build pipeline; a failure discards the build dir with live
	// state untouched. Optional (nil-safe) for orchestrator tests only — the
	// production wiring in rebuild() always sets it.
	verifyCompat func(m RebuildManifest, buildDir string) error
	// prepareTools fetches the build tools the target release pins (pnpm, Go,
	// Node) that this install does not have yet, then verifies them. A target
	// whose tools cannot be fetched is refused here, before the build, with the
	// release to deploy instead. Optional (nil-safe) for orchestrator tests
	// only — the production wiring in rebuild() always sets it.
	prepareTools func(buildDir string) error
	pipeline     func(job *installjob.Job, buildDir string) (buildOutput, error)
	// tagLog saves the build id on this job's pkg_install_log row. It runs
	// before backupDB, so the snapshot a rollback restores carries it too:
	// the boot reconciler finds the rolled-back build's rows by it whichever
	// database (snapshot or finalized) is live. Optional (nil-safe).
	tagLog    func(buildID string) error
	backupDB  func() error
	restoreDB func() error
	syncMig   func(buildDir string) (SyncResult, error)
	activate  func(buildID string) error
	// recoverDB re-bootstraps the live app's DB pools after the out-of-band DB
	// access of backupDB + syncMig, so the post-activate registry/build-record
	// writes see the real tables. Optional (nil-safe).
	recoverDB func() error
	// recordBuild persists the pkg_build row (release id + native OTA bundles)
	// the /api/app/update endpoint and the revert/rollback UI read. Runs after a
	// successful build, before restart. Optional (nil-safe).
	recordBuild    func(out buildOutput) error
	commitRegistry func() error
	prune          func(keep int) error
	// finalizeLog records the terminal state of the pkg_install_log row the UI
	// polls (status endpoint). It MUST run before restart(): without a
	// supervisor restart os.Exit's the process, and under one the process may
	// be drained at any moment after, so a deferred finalize might never fire.
	// Optional (nil-safe).
	finalizeLog func(status, errMsg string)
	restart     func()
}

// fail finalizes the install log (if any) and marks the job failed. Used at
// every pre-activation failure exit so the status endpoint reports the failure
// instead of hanging the UI poller.
func (d rebuildDeps) jobRun() *jobRun {
	if d.run != nil {
		return d.run
	}
	return detachedRun(context.Background())
}

func (d rebuildDeps) fail(job *installjob.Job, step string, err error) error {
	if d.finalizeLog != nil {
		d.finalizeLog("failed", err.Error())
	}
	return failJob(job, step, err)
}

// rebuildWith runs the full rebuild: assemble → build → backup → migrate →
// activate → commit registry → prune → restart. UP migrations are NOT applied
// here; the freshly-built binary applies them on its post-swap boot. On any
// failure before activation the build dir is discarded and (if the DB was
// already backed up) the DB is restored, leaving the live `current` unchanged.
//
// When the app terminates, the build steps stop at once (their commands are
// bound to the run's ctx) and the build is discarded, live state untouched.
// The database tail does not start once the terminate has come, and the
// backup copy that opens it stops at the cancel. From the migration sync on,
// the tail runs to its end: the sync changes the live database, and the
// supervisor can roll that back only once the tail has armed the backup
// (see restartOntoBuild).
func rebuildWith(job *installjob.Job, m RebuildManifest, d rebuildDeps) error {
	buildDir := filepath.Join(stateBuildsDir(), m.BuildID)
	rebuildStart := monoNow()
	run := d.jobRun()
	// discard ends a job the terminate stopped before its tail.
	discard := func(step string, err error) error {
		jobLogf(job, "stopped: %v — discarding build dir %s (live state untouched)", err, buildDir)
		_ = os.RemoveAll(buildDir)
		return d.fail(job, step, err)
	}

	// Document exactly what this build is assembled from — the most useful single
	// line for reproducing / post-morteming a build later.
	jobLogf(job, "rebuild starting: %s", memberSetSummary(m))
	jobLogf(job, "build dir: %s  (state root: %s)", buildDir, resolveStateDir())

	emitProgress(job, "Gathering components", progAssembleStart, "")
	if err := timeStep(job, "assemble", func() error { return d.assemble(m, buildDir) }); err != nil {
		return d.fail(job, "assemble", run.cause(err))
	}
	if err := run.checkpoint(); err != nil {
		return discard("assemble", err)
	}
	if d.verifyCompat != nil {
		emitProgress(job, "Checking compatibility", progAssembleEnd, "")
		if err := timeStep(job, "verify peer versions", func() error { return d.verifyCompat(m, buildDir) }); err != nil {
			jobLogf(job, "peer-version verify failed — discarding build dir %s (live state untouched)", buildDir)
			_ = os.RemoveAll(buildDir)
			return d.fail(job, "compat", run.cause(err))
		}
		if err := run.checkpoint(); err != nil {
			return discard("compat", err)
		}
	}
	if d.prepareTools != nil {
		emitProgress(job, "Getting build tools", progAssembleEnd, "")
		if err := timeStep(job, "prepare build tools", func() error { return d.prepareTools(buildDir) }); err != nil {
			jobLogf(job, "build tools unavailable — discarding build dir %s (live state untouched)", buildDir)
			_ = os.RemoveAll(buildDir)
			return d.fail(job, "tools", run.cause(err))
		}
		if err := run.checkpoint(); err != nil {
			return discard("tools", err)
		}
	}
	out, err := d.pipeline(job, buildDir)
	if err != nil {
		// Failure precedes the DB backup; live state untouched. Discard build.
		jobLogf(job, "build failed — discarding build dir %s (live state untouched)", buildDir)
		_ = os.RemoveAll(buildDir)
		return d.fail(job, "build", run.cause(err))
	}
	if err := run.enterTail(); err != nil {
		return discard("build", err)
	}
	// Tag before the backup: if the new build is rolled back, the boot
	// reconciler finds this job's row by the build id in whichever database
	// is then live. Only bookkeeping, so a failure does not stop the rebuild.
	if d.tagLog != nil {
		if err := d.tagLog(m.BuildID); err != nil {
			jobLogf(job, "WARNING: could not save the build id on the install log (a rollback may not mark it): %v", err)
		}
	}
	// From here the DB may change — back it up so we can roll back.
	emitProgress(job, "Backing up your data", progBackupDB, "")
	// Every failure from here until activation leaves this process serving, so
	// each one resumes writes after it has put the database back.
	resumeWrites := pauseWritesForBackup(d.app)
	if err := timeStep(job, "backup database", d.backupDB); err != nil {
		_ = os.RemoveAll(buildDir)
		resumeWrites()
		return d.fail(job, "backup", run.cause(err))
	}
	// The last point the terminate can stop the rebuild: the database is
	// still the one the backup copied, so there is nothing to restore.
	if err := run.checkpoint(); err != nil {
		resumeWrites()
		return discard("backup", err)
	}
	emitProgress(job, "Updating your data", progSyncMig, "")
	if err := timeStep(job, "sync migrations", func() error {
		res, mErr := d.syncMig(buildDir)
		if mErr == nil {
			logSyncResult(job, res)
		}
		return mErr
	}); err != nil {
		jobLogf(job, "migration sync failed — restoring DB backup + discarding build")
		restore(d)
		_ = os.RemoveAll(buildDir)
		resumeWrites()
		return d.fail(job, "migrate", err)
	}
	emitProgress(job, "Switching to the new version", progActivate, "")
	if err := timeStep(job, "activate build", func() error { return d.activate(m.BuildID) }); err != nil {
		jobLogf(job, "activate failed — restoring DB backup")
		restore(d)
		resumeWrites()
		return d.fail(job, "activate", err)
	}
	jobLogf(job, "current symlink now points at build %s", m.BuildID)
	// backupDatabase (VACUUM INTO) and the migration sync access the SQLite file
	// out-of-band, which leaves the live app's connection pools pointed at a stale
	// view (observed: recordBuild/commitRegistry hit "no such table: pkg_registry"
	// against a detached DB). Re-bootstrap the pools so the post-activate registry
	// + build-record writes land in the real DB. (The old in-place pipeline did the
	// same via recoverLiveDBAfterExternalWrite after its migrate subprocess.)
	if d.recoverDB != nil {
		if err := timeStep(job, "reconnect DB pools", d.recoverDB); err != nil {
			jobLogf(job, "WARNING: recoverDB failed (post-activate writes may not land): %v", err)
		}
	}
	if d.recordBuild != nil {
		if err := d.recordBuild(out); err != nil {
			// The build is already live; failing to record the pkg_build row only
			// affects OTA-update advertisement + the rollback UI, not correctness.
			// Log and continue rather than abort an already-activated build.
			jobLogf(job, "WARNING: recordBuild failed (OTA + rollback-target metadata missing): %v", err)
		} else {
			jobLogf(job, "recorded pkg_build %s (release %s, %d native bundle(s))",
				m.BuildID, out.ReleaseID, len(out.Bundles))
		}
	}
	emitProgress(job, "Finishing up", progCommit, "")
	if d.commitRegistry != nil {
		if err := d.commitRegistry(); err != nil {
			// The build is already live; a registry mirror failure is logged but
			// not fatal — the next boot reconciles from the live tree. Don't
			// restore the DB (the new schema is correct) or unflip the symlink.
			jobLogf(job, "WARNING: commitRegistry failed (admin inventory may lag; reconciles on next boot): %v", err)
		} else {
			jobLogf(job, "registry mirrored to the live build")
		}
	}
	// Pruning is housekeeping that can take seconds on a large build tree; a
	// terminating app leaves it to the next rebuild.
	if d.prune != nil && run.stopping() {
		jobLogf(job, "build prune skipped: the server is shutting down")
	} else if d.prune != nil {
		if err := d.prune(buildsToKeep); err != nil {
			jobLogf(job, "WARNING: build prune failed (old builds retained): %v", err)
		}
	}
	job.Status = "success"
	jobLogf(job, "rebuild succeeded in %s — restarting onto build %s", monoSince(rebuildStart), m.BuildID)
	// Finalize the install log BEFORE restart: without a supervisor the
	// process exits at once, and under one it may be drained at any moment.
	if d.finalizeLog != nil {
		d.finalizeLog("success", "")
	}
	emitProgress(job, "Restarting", progRestart, "")
	emitComplete(job, "success", "")
	d.restart()
	return nil
}

func restore(d rebuildDeps) {
	if d.restoreDB != nil {
		if err := d.restoreDB(); err != nil {
			srvLog.Error("rebuild: DB restore failed", "err", err)
			return
		}
		// The restore overwrote data.db (and cleared its WAL) underneath the still-
		// running live app, whose connection pool holds a now-stale mmap of the old
		// WAL index — its next write would fail "disk image is malformed". Re-open
		// the pools so the live process (which keeps serving after a pre-activation
		// failure) sees the restored DB cleanly. Post-activation failures are rolled
		// back by the supervisor once this process has stopped, so this only
		// matters here.
		if d.recoverDB != nil {
			if err := d.recoverDB(); err != nil {
				srvLog.Error("rebuild: DB reconnect after restore failed", "err", err)
			}
		}
	}
}

func failJob(job *installjob.Job, step string, err error) error {
	job.Status = "failed"
	job.Error = err.Error()
	// Report the failure under the user-facing step the job was on; the
	// internal step name stays in the message for the debug log.
	shown := job.Step
	if shown == "" {
		shown = step
	}
	emitProgress(job, shown, job.Progress, "FAILED: "+step+": "+err.Error())
	emitComplete(job, "failed", job.Error)
	// Surface the failure to Sentry (background jobs bypass the request-scoped
	// middleware). No-op when Sentry isn't configured. A job the terminate
	// stopped is not a fault.
	if !errors.Is(err, errRebuildCancelled) {
		captureRebuildFailure(job, job.Action, step, err)
	}
	return err
}

// rebuild wires the production dependencies and runs the full rebuild for the
// given desired manifest. It is the single entry point every mutating package
// operation (install / uninstall / version change / core upgrade) funnels into.
// logRecord is the pkg_install_log row the status endpoint polls; it is
// finalized (success/failed) before the restart so the UI poller terminates.
func rebuild(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job, m RebuildManifest, logRecord *core.Record) error {
	return rebuildWith(job, m, productionRebuildDeps(run, app, job, m, logRecord))
}

// productionRebuildDeps builds the real dependency set rebuild() runs with.
// Split from rebuild() so a test can assert the production wiring (e.g. that
// verifyCompat is actually bound to verifyTargetPeerVersions) instead of only
// exercising the orchestrator with stubs.
//
// Every build step is bound to run's ctx. The steps after the backup are not:
// they are the tail, which runs to its end once it has changed the database.
func productionRebuildDeps(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job, m RebuildManifest, logRecord *core.Record) rebuildDeps {
	buildDir := filepath.Join(stateBuildsDir(), m.BuildID)
	ctx := run.ctx

	// backupDatabase returns the restore closure; capture it across steps.
	var restoreClosure func() error

	return rebuildDeps{
		run:      run,
		app:      app,
		assemble: func(mm RebuildManifest, bd string) error { return assembleBuild(ctx, job, mm, bd) },
		verifyCompat: func(mm RebuildManifest, bd string) error {
			if err := pkgbuild.VerifyTargetPeerVersionsContext(ctx, mm, bd); err != nil {
				return err
			}
			logRecipeHashBreadcrumb(ctx, job, bd)
			return nil
		},
		prepareTools: func(bd string) error { return prepareBuildTools(ctx, job, bd) },
		pipeline: func(j *installjob.Job, bd string) (buildOutput, error) {
			return runBuildPipeline(ctx, app, j, bd, m.BuildID)
		},
		tagLog: func(buildID string) error { return tagInstallLog(app, logRecord, buildID) },
		backupDB: func() error {
			r, e := backupDatabase(ctx, filepath.Join(buildDir, "tinycld"))
			restoreClosure = r
			return e
		},
		restoreDB: func() error {
			if restoreClosure != nil {
				return restoreClosure()
			}
			return nil
		},
		syncMig: func(bd string) (SyncResult, error) {
			newSet, err := buildMigrationFiles(bd)
			if err != nil {
				return SyncResult{}, err
			}
			applied, err := appliedMigrationFiles(app)
			if err != nil {
				return SyncResult{}, err
			}
			// Run the NEW build's down migrations, not this process's. The
			// symlink swap (activateBuild) happens AFTER this step and only
			// renames a path — the old binary is still executing here, so its
			// the app's migrations list holds the OUTGOING downs. A release that fixes
			// a broken down migration would otherwise never be able to run it.
			// sandboxed=false: a self-hosted deployment loads its own migrations
			// unsandboxed (tinycld/server/main.go sets no Sandboxed flag), so the
			// incoming downs must run with the capabilities the ups had.
			incoming, err := LoadIncomingMigrations(buildMigrationsDir(bd), false, BuildJsvmOnInit(app))
			if err != nil {
				return SyncResult{}, err
			}
			jobLogf(job, "loaded %d down migration(s) from the incoming build (%s)", incoming.Len(), incoming.Dir())
			res, err := syncMigrations(app, applied, newSet, incoming.Resolve)
			if err != nil {
				return res, err
			}
			// On uninstall, clear any of the package's history rows whose Down was
			// skipped (unregistered) so a future reinstall isn't blocked by stale
			// "already applied" rows. Best-effort: a failure here is logged, not
			// fatal — the build is already correct schema-wise.
			if job.Action == "uninstall" && len(res.SkippedUnregistered) > 0 {
				purged, pErr := purgeUnregisteredPackageRows(app, job.Slug, res.SkippedUnregistered)
				if pErr != nil {
					// Includes the deliberate refusal when the package's collections
					// survived the skipped Down. Keeping the rows is the SAFE outcome:
					// history matches the schema that exists, so a reinstall skips the
					// Up instead of re-running it and crash-looping the server. The
					// leftover tables are reported by the SkippedUnregistered line above.
					jobLogf(job, "did not purge stranded %s migration rows: %v", job.Slug, pErr)
				} else if len(purged) > 0 {
					jobLogf(job, "purged %d stranded %s _migrations row(s) whose Down was unregistered: %s", len(purged), job.Slug, strings.Join(purged, ", "))
				}
			}
			return res, nil
		},
		activate:  activateBuild,
		recoverDB: func() error { return recoverLiveDBAfterExternalWrite(app) },
		recordBuild: func(out buildOutput) error {
			return recordRebuildBuild(app, m, buildDir, out)
		},
		commitRegistry: func() error {
			// On a user-initiated uninstall, delete the package's registry row
			// (job.Slug is the registry slug); other operations pass "" and keep the
			// disable-on-absence behavior.
			uninstalled := ""
			if job.Action == "uninstall" {
				uninstalled = job.Slug
			}
			return commitRegistry(app, m, buildDir, uninstalled)
		},
		prune: pruneBuilds,
		finalizeLog: func(status, errMsg string) {
			finalizeInstallLog(app, logRecord, status, errMsg, job.LogLines)
		},
		restart: func() { restartOntoBuild(ctx, app, m.BuildID, false) },
	}
}

// restartOntoBuild is the post-activation success path's restart, and
// reports whether the restart is under way (see requestRestart).
//
// Once ctx has ended the app is terminating: the backup is armed and the WAL
// checkpointed as always, but no restart is asked for. The process ends
// anyway, and the supervisor's next start boots the `current` build it finds
// armed, checks it, and rolls it back if it does not become ready. Asking
// would only hold the terminate for the supervisor's ack.
func restartOntoBuild(ctx context.Context, app *pocketbase.PocketBase, buildID string, cold bool) (underway bool) {
	// Arm the surviving data.db.backup as a rollback snapshot BEFORE the
	// restart. DOWN migrations already ran against the live DB and the symlink
	// already flipped, so if the new build never becomes ready the supervisor
	// must restore the DB (not just the symlink). Arming leaves the backup file
	// in place + drops a marker the supervisor commits (deletes) once the new
	// build is ready.
	armDatabaseBackup(buildID)
	// Flush all pre-restart writes (install-log finalize, registry mirror)
	// from the WAL into data.db before the restart, or the new binary reads a
	// data.db missing them.
	checkpointWAL(app)
	if ctx.Err() != nil {
		srvLog.Info("not asking for a restart: the server is shutting down; its next start boots the new build", "buildID", buildID)
		return false
	}
	return requestRestart(app, cold)
}

// logRecipeHashBreadcrumb best-effort computes and logs the build's recipe
// hash (DESIGN-org-package-agency D4) from what assemble recorded, so
// operators can correlate standalone builds with a content-addressed build cache
// once it exists. Never fatal — World A does not consume the hash. The common
// unavailability reason today: a FromCurrent member copied from an active
// build that predates members.lock.json carries no integrity, which
// RecipeHash refuses by design.
func logRecipeHashBreadcrumb(ctx context.Context, job *installjob.Job, buildDir string) {
	tc, err := pkgbuild.DetectToolchain(pkgbuild.RunnerFor(ctx))
	if err != nil {
		jobLogf(job, "recipe hash unavailable: %v", err)
		return
	}
	hash, err := pkgbuild.RecipeHashForBuild(buildDir, tc)
	if err != nil {
		jobLogf(job, "recipe hash unavailable: %v", err)
		return
	}
	jobLogf(job, "recipe hash: %s", hash)
}

// recordRebuildBuild persists the pkg_build row for a freshly-activated build:
// its release id and the native OTA bundle metadata /api/app/update serves, plus
// enough identity for the rollback UI to offer this build as a revert target.
// recordBuild() demotes the prior `current` row to `available` in the same
// transaction. binary_archived is always true — every rebuild compiles a server
// binary that travels with its build dir.
func recordRebuildBuild(app core.App, m RebuildManifest, buildDir string, out buildOutput) error {
	// The build is labeled by the member the operation CHANGED — the one member
	// that isn't FromCurrent. The rollback UI finds revert targets by
	// (pkg_slug, version), so this must be the changed package (e.g. "todo"), not
	// an arbitrary unchanged member. version comes from the built manifest (semver),
	// not the delta's git tag.
	slug, version := changedMember(m, buildDir)

	// Promote the staged native OTA bundles into the durable build archive so
	// /api/app/bundle can serve them (see archiveNativeBundlesToRelease). Done
	// before recording the row so a failed archive aborts BEFORE we advertise a
	// bundle URL that would 404.
	if len(out.Bundles) > 0 {
		if err := archiveNativeBundlesToRelease(m.BuildID, out.StageDir); err != nil {
			return err
		}
	}

	fields := map[string]any{
		"build_id":        m.BuildID,
		"pkg_slug":        slug,
		"version":         version,
		"action":          "install",
		"binary_archived": true,
		"release_id":      out.ReleaseID,
		"bundles":         serializeBundles(out.Bundles),
	}
	_, err := recordBuild(app, fields)
	return err
}

// archiveNativeBundlesToRelease copies the staged native OTA bundles from the
// transient release-staging dir (stageDir/native/) into the durable build
// archive's release dir (buildArchiveFor(buildID).release/native/).
//
// This closes a gap in the install pipeline: the pipeline stages native bundles
// into release-staging/<id>/native/ for the supervisor's web promote, but
// /api/app/bundle (serveBuildFile) and the revert/rollback path read from the
// build archive's release/native/ — which nothing else populates for an install
// build (only the base seed copies a release dir). Without this step the OTA
// manifest advertises a bundle URL whose file 404s, so the app finds an update,
// fails to download it, and never reloads. The relative layout under native/ is
// preserved so the bundle_file/asset paths recorded in pkg_build resolve.
func archiveNativeBundlesToRelease(buildID, stageDir string) error {
	archiveRelease := buildArchiveFor("", buildID).release
	if err := os.MkdirAll(archiveRelease, 0o755); err != nil {
		return fmt.Errorf("create build archive release dir: %w", err)
	}
	if err := copyDir(filepath.Join(stageDir, "native"), filepath.Join(archiveRelease, "native")); err != nil {
		return fmt.Errorf("archive native OTA bundles into release: %w", err)
	}
	return nil
}

// changedMember returns the registry slug + semver of the member the rebuild
// changed (the single non-FromCurrent member). Falls back to the base when every
// member is FromCurrent (a pure rebuild). The version is read from the built
// manifest so it's the package semver, not a git-tag delta string.
func changedMember(m RebuildManifest, buildDir string) (slug, version string) {
	for _, ms := range m.Members {
		if !ms.FromCurrent {
			s := memberSlugToRegistry(ms.Slug)
			v := changedMemberVersion(buildDir, s, ms.Slug)
			if v == "" {
				v = ms.Version
			}
			return s, v
		}
	}
	// Every member unchanged — label by the base.
	if ms, ok := m.MemberBySlug(baseMemberSlug); ok {
		return baseRegistrySlug, ms.Version
	}
	return baseRegistrySlug, ""
}

// buildCurrentMemberSet reads installed/bundled pkg_registry rows into the
// member set the current live build represents. The base row (slug "core") maps
// to the tinycld member. Always includes tinycld.
//
// A bundled app the owner hid is "disabled", yet its code is still in the
// build, so it stays in the set: leaving it out would make the next install,
// upgrade or uninstall rebuild without it, and re-enabling it would then
// point at code that is gone. A disabled row that is not bundled has no code
// in the build (it left it), so it stays out.
func buildCurrentMemberSet(app core.App) ([]MemberSpec, error) {
	recs, err := app.FindAllRecords("pkg_registry",
		dbx.In("status", "installed", "bundled", "disabled"))
	if err != nil {
		return nil, err
	}
	bundled := bundledSlugSet()
	out := make([]MemberSpec, 0, len(recs))
	for _, r := range recs {
		slug := r.GetString("slug")
		if r.GetString("status") == "disabled" && !bundled[slug] {
			continue
		}
		out = append(out, MemberSpec{
			Slug:    registrySlugToMember(slug),
			Version: r.GetString("version"),
			Spec:    r.GetString("npm_package"),
		})
	}
	return out, nil
}

// commitRegistry mirrors the just-activated manifest into pkg_registry so the
// admin inventory reflects the live build:
//   - existing rows for present members: version/spec updated, status set to
//     installed (bundled rows keep "bundled", and a hidden bundled row stays
//     "disabled");
//   - present members with NO row yet (a fresh install): a full row is created
//     from the member's manifest parsed out of the build dir;
//   - the row for uninstalledSlug (a user-initiated uninstall): DELETED, so the
//     package disappears from the admin list entirely rather than lingering as a
//     "disabled" row (which couldn't be toggled back on — its code is gone);
//   - any OTHER row absent from the manifest (e.g. a build reverted past a
//     package, which isn't a user uninstall): marked disabled, not deleted.
//
// uninstalledSlug is the registry slug the current operation uninstalled, or ""
// for install/version/revert. buildDir is the active build's root, used to parse
// newly-installed members' manifests for the create path.
func commitRegistry(app core.App, m RebuildManifest, buildDir, uninstalledSlug string) error {
	present := map[string]MemberSpec{}
	for _, ms := range m.Members {
		present[memberSlugToRegistry(ms.Slug)] = ms
	}
	recs, err := app.FindAllRecords("pkg_registry")
	if err != nil {
		return err
	}
	bundled := bundledSlugSet()
	seen := map[string]bool{}
	for _, r := range recs {
		slug := r.GetString("slug")
		ms, ok := present[slug]
		if !ok {
			// The slug this operation explicitly uninstalled — remove its row so it
			// leaves the admin list entirely (a kept "disabled" row was the source of
			// the "can't re-enable / still shows up" bug: toggling its status back to
			// installed never returns the code that uninstall removed).
			if slug == uninstalledSlug && uninstalledSlug != "" {
				if err := app.Delete(r); err != nil {
					return err
				}
				srvLog.Info("registry entry deleted (uninstalled)", "slug", slug)
				continue
			}
			// Absent for another reason (reverted past, etc.) — disable, don't delete.
			if r.GetString("status") != "bundled" && r.GetString("status") != "disabled" {
				r.Set("status", "disabled")
				if err := app.Save(r); err != nil {
					return err
				}
				srvLog.Info("registry entry disabled (absent from build)", "slug", slug)
			}
			continue
		}
		seen[slug] = true
		changed := false
		// For a CHANGED member (fetched fresh), the authoritative version is the
		// built package's manifest version (semver, e.g. "2.0.0"), NOT the delta's
		// target string which may be a git TAG ("v2.0.0"). Parse it from the build
		// so the registry stores what the rest of the system compares against.
		// FromCurrent members are unchanged — keep their existing version.
		version := ms.Version
		if !ms.FromCurrent {
			if v := changedMemberVersion(buildDir, slug, ms.Slug); v != "" {
				version = v
			}
		}
		if version != "" && r.GetString("version") != version {
			r.Set("version", version)
			changed = true
		}
		if ms.Spec != "" && r.GetString("npm_package") != ms.Spec {
			r.Set("npm_package", ms.Spec)
			changed = true
		}
		// A hidden bundled app is in the build (see buildCurrentMemberSet) but
		// must stay hidden; only the owner's toggle shows it again.
		isHiddenBundled := r.GetString("status") == "disabled" && bundled[slug]
		if !isHiddenBundled && r.GetString("status") != "bundled" && r.GetString("status") != "installed" {
			r.Set("status", "installed")
			changed = true
		}
		if changed {
			if err := app.Save(r); err != nil {
				return err
			}
			srvLog.Info("registry entry updated", "slug", slug, "version", r.GetString("version"), "status", r.GetString("status"))
		}
	}
	// Create rows for freshly-installed members (no existing row). Parse each
	// one's manifest from the build dir for the full registry fields.
	for regSlug, ms := range present {
		if seen[regSlug] {
			continue
		}
		if err := createRegistryRowFromBuild(app, buildDir, ms); err != nil {
			return fmt.Errorf("create registry row for %s: %w", ms.Slug, err)
		}
		srvLog.Info("registry entry created", "slug", regSlug)
	}
	return nil
}

// manifestVersionFromBuild returns the member's semver version parsed from its
// manifest in the build dir, or "" if it can't be read. Used to store the real
// package version in the registry instead of a delta's git-tag string.
func manifestVersionFromBuild(buildDir, slug string) string {
	manifest, err := parseManifestViaNode(filepath.Join(buildDir, slug))
	if err != nil {
		return ""
	}
	return manifest.Version
}

// changedMemberVersion returns the semver to store in the registry row `regSlug`
// for the just-built member `memberSlug`. The base is special: its registry slug
// is "core" but it ships as the `tinycld` member, and the version users track is
// CORE's (the nested tinycld/core/package.json), NOT the app shell's
// tinycld/package.json. Everything else reads its own member manifest.
func changedMemberVersion(buildDir, regSlug, memberSlug string) string {
	if regSlug == baseRegistrySlug {
		if v := packageJSONVersion(filepath.Join(buildDir, baseMemberSlug, "core", "package.json")); v != "" {
			return v
		}
	}
	return manifestVersionFromBuild(buildDir, memberSlug)
}

// createRegistryRowFromBuild parses the member's manifest out of the build dir
// and inserts a full pkg_registry row via upsertPkgRegistry (which handles the
// create path). The member source lives at <buildDir>/<memberSlug>.
func createRegistryRowFromBuild(app core.App, buildDir string, ms MemberSpec) error {
	pkgDir := filepath.Join(buildDir, ms.Slug)
	manifest, err := parseManifestViaNode(pkgDir)
	if err != nil {
		return err
	}
	mj, err := json.Marshal(manifest)
	if err != nil {
		return err
	}
	return upsertPkgRegistry(app, manifest, ms.Spec, mj)
}

// setDelta is the single mutation applied to the current member set.
// op ∈ {"install","version","uninstall"}. For uninstall only slug matters.
type setDelta struct {
	op      string
	slug    string
	version string
	spec    string
}

// desiredSet computes the target member set: the current set with delta applied.
// Install/version replaces (or appends) the slug's spec+version; uninstall drops
// it. Every other member is carried through unchanged.
func desiredSet(buildID string, current []MemberSpec, d setDelta) RebuildManifest {
	return desiredSetMulti(buildID, current, []setDelta{d})
}

// desiredSetMulti applies SEVERAL deltas to the current set in one pass. This is
// not the same as folding desiredSet over the deltas: every member a delta does
// not touch is marked FromCurrent, so a second fold would re-mark the member the
// FIRST fold had just marked for a fresh fetch. The build would then copy that
// member's OLD code from the live build while reporting the new version as
// staged — and only the last delta in the list would actually take effect.
//
// That is how a combined "upgrade core + upgrade mail" produced a build with the
// new mail against the OLD core, failing the peer-version check with a core
// version the user had explicitly asked to upgrade away from.
func desiredSetMulti(buildID string, current []MemberSpec, deltas []setDelta) RebuildManifest {
	changed := make(map[string]setDelta, len(deltas))
	order := make([]string, 0, len(deltas))
	for _, d := range deltas {
		if _, seen := changed[d.slug]; !seen {
			order = append(order, d.slug)
		}
		// A later delta for the same slug wins — the caller's last word.
		changed[d.slug] = d
	}

	out := make([]MemberSpec, 0, len(current)+len(deltas))
	replaced := make(map[string]bool, len(deltas))
	for _, ms := range current {
		if d, ok := changed[ms.Slug]; ok {
			switch d.op {
			case "uninstall":
				replaced[d.slug] = true
				continue // drop it
			case "install", "version":
				// The changed member is fetched fresh (FromCurrent stays false).
				out = append(out, MemberSpec{Slug: d.slug, Version: d.version, Spec: d.spec})
				replaced[d.slug] = true
				continue
			}
		}
		// Unchanged members are copied from the currently-active build, NOT
		// re-fetched — re-resolving their spec could drift them (e.g. the tinycld
		// base from github HEAD) below the running version.
		ms.FromCurrent = true
		out = append(out, ms)
	}
	for _, slug := range order {
		d := changed[slug]
		if !replaced[slug] && (d.op == "install" || d.op == "version") {
			out = append(out, MemberSpec{Slug: d.slug, Version: d.version, Spec: d.spec})
		}
	}
	return RebuildManifest{BuildID: buildID, Members: out}
}
