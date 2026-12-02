package coreserver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"tinycld.org/core/installjob"
)

// newBuildID returns a fresh, server-generated build id. Never client-settable.
func newBuildID() string {
	return fmt.Sprintf("build-%d", time.Now().UnixMilli())
}

// finishJob is the cleanup every rebuild-based pipeline shares: clear the
// single-flight slot and close the job's Done channel so any caller awaiting
// it unblocks. The rebuild runner (jobRun.exec) calls it when a job returns.
func finishJob(job *installjob.Job) {
	// Release compares before clearing, so a late unwind cannot evict whoever
	// holds the interlock now.
	installjob.Release(job)
	close(job.Done)
}

// resolveInstallSlugVersion packs the install spec just far enough to read its
// manifest, returning the package slug + version. It mirrors the old install
// pipeline's validate→pack→parse→validate prologue but performs NO workspace
// mutation — the real fetch happens again inside the rebuild's assemble step.
func resolveInstallSlugVersion(ctx context.Context, app *pocketbase.PocketBase, job *installjob.Job) (slug, version string, err error) {
	// The resolve pre-flight (pack just far enough to read the manifest) occupies
	// a tiny band below the assemble band [progAssembleStart, …) so the bar never
	// jumps backward when assembleBuild re-fetches the member for real.
	emitProgress(job, "Checking the package", 1, "Checking "+job.NpmPkg)
	if err := validatePackageSpec(job.NpmPkg); err != nil {
		return "", "", err
	}
	tmp, err := os.MkdirTemp("", "tinycld-resolve-*")
	if err != nil {
		return "", "", err
	}
	defer os.RemoveAll(tmp)

	emitProgress(job, "Downloading the package", 2, job.NpmPkg)
	if _, err := runCmdContext(ctx, tmp, "npm", "pack", job.NpmPkg, "--pack-destination", tmp); err != nil {
		return "", "", fmt.Errorf("npm pack: %w", err)
	}
	tgz, _ := filepath.Glob(filepath.Join(tmp, "*.tgz"))
	if len(tgz) == 0 {
		return "", "", fmt.Errorf("no .tgz after npm pack")
	}
	if _, err := runCmdContext(ctx, tmp, "tar", "xzf", tgz[0], "-C", tmp); err != nil {
		return "", "", err
	}
	extractDir := filepath.Join(tmp, "package")
	manifest, err := parseManifestViaNodeContext(ctx, extractDir)
	if err != nil {
		return "", "", fmt.Errorf("parse manifest: %w", err)
	}
	emitProgress(job, "Reading package details", 3, fmt.Sprintf("%s (%s)", manifest.Name, manifest.Slug))

	// The compat gate below reads the database; nothing of it runs once the
	// app is terminating.
	if err := ctx.Err(); err != nil {
		return manifest.Slug, manifest.Version, err
	}
	bundledSlugs := getBundledSlugs(app)
	hasGoPrereqs := checkGoBuildPrereqs() == nil
	if err := validateManifest(manifest, hasGoPrereqs, bundledSlugs); err != nil {
		return "", "", err
	}
	// Gate on the package's declared peerVersions before any workspace mutation or
	// migration runs. Without this a package with a hard dependency (e.g. a
	// relation field into another package's collection) installs against an absent
	// dependency, its create migration throws and rolls back, and the install
	// reports success with no tables created. Failing here surfaces the missing
	// dependency as a clear error instead. The slug is now known, so the caller has
	// already keyed the install-log row to it (updateInstallLogSlug) — a violation
	// is therefore observable via /status/<slug>.
	if err := checkInstallCompat(app, manifest); err != nil {
		return manifest.Slug, manifest.Version, err
	}
	return manifest.Slug, manifest.Version, nil
}

// runInstallRebuild installs a package by computing the desired set (current +
// the new member) and triggering a full rebuild.
func runInstallRebuild(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job) {
	// Create the install-log row up front (slug falls back to the npm spec until
	// resolved) so the status endpoint the UI polls has something to report.
	logRecord := run.createLog("install")
	jobLogf(job, "INSTALL requested: spec=%s (job %s)", job.NpmPkg, job.ID)

	slug, version, err := resolveInstallSlugVersion(run.ctx, app, job)
	err = run.cause(err)
	// resolveInstallSlugVersion returns the slug as soon as the manifest parses,
	// even when it then fails (e.g. the compat gate). Key the install-log row to
	// that slug BEFORE finalizing, so a resolve/compat failure is observable via
	// /status/<slug> rather than only under the raw npm spec.
	if slug != "" {
		job.Slug = slug
		updateInstallLogSlug(app, logRecord, slug)
	}
	if err != nil {
		finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
		_ = failJob(job, "resolve", err)
		return
	}

	current, err := buildCurrentMemberSet(app)
	if err != nil {
		finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
		_ = failJob(job, "registry", err)
		return
	}
	m := desiredSet(newBuildID(), current, setDelta{
		op: "install", slug: slug, version: version, spec: job.NpmPkg,
	})
	if err := rebuild(run, app, job, m, logRecord); err != nil {
		job.Status = "failed"
		job.Error = err.Error()
	}
}

// runUninstallRebuild uninstalls a package by computing the desired set (current
// minus the member) and triggering a full rebuild.
func runUninstallRebuild(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job) {
	logRecord := run.createLog("uninstall")
	jobLogf(job, "UNINSTALL requested: slug=%s (job %s)", job.Slug, job.ID)

	current, err := buildCurrentMemberSet(app)
	if err != nil {
		finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
		_ = failJob(job, "registry", err)
		return
	}
	member := registrySlugToMember(job.Slug)
	m := desiredSet(newBuildID(), current, setDelta{op: "uninstall", slug: member})
	if err := rebuild(run, app, job, m, logRecord); err != nil {
		job.Status = "failed"
		job.Error = err.Error()
	}
}

// revertTargetSlug returns the pkg_slug recorded for a build (the changed
// member, e.g. "todo"), so the revert's install-log + status endpoint key on the
// package the UI polls. Falls back to the build id if the row is missing.
func revertTargetSlug(app *pocketbase.PocketBase, buildID string) string {
	rec, err := app.FindFirstRecordByFilter("pkg_build", "build_id = {:id}", map[string]any{"id": buildID})
	if err != nil || rec == nil {
		return buildID
	}
	if s := rec.GetString("pkg_slug"); s != "" {
		return s
	}
	return buildID
}

// loadBuildManifest reads builds/<id>/manifest.json for a retained build.
func loadBuildManifest(buildID string) (RebuildManifest, error) {
	path := filepath.Join(stateBuildsDir(), buildID, "manifest.json")
	b, err := os.ReadFile(path)
	if err != nil {
		return RebuildManifest{}, err
	}
	var m RebuildManifest
	if err := json.Unmarshal(b, &m); err != nil {
		return RebuildManifest{}, err
	}
	return m, nil
}

// runRevertRebuild reactivates a previously-built, still-retained build dir.
// No rebuild or re-fetch happens: the target tree already exists complete on
// disk. We back up the DB, sync the schema to the target build's migration set
// (reverting any migrations newer builds applied), flip the `current` symlink
// to the target, mirror its manifest into the registry, and restart.
//
// A revert is all database tail. The terminate stops it before the tail
// starts and during the backup copy; from the migration sync on it runs to
// its end, as rebuildWith's tail does.
func runRevertRebuild(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job) {
	targetID := job.BuildID
	// The install-log + status endpoint key on pkg_slug. The UI polls
	// status/<pkg_slug> for revert/success, so the revert must log under the
	// package the target build represents (e.g. "todo"), NOT the build id.
	// Resolve it from the target's pkg_build row (labeled by the changed member).
	job.Slug = revertTargetSlug(app, targetID)
	logRecord := run.createLog("revert")
	failRevert := func(step string, err error) {
		finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
		_ = failJob(job, step, err)
	}

	revertStart := monoNow()
	jobLogf(job, "revert starting: reactivating retained build %s (package %s) — NO rebuild", targetID, job.Slug)
	emitProgress(job, "Checking the saved version", 5, "")
	targetDir := filepath.Join(stateBuildsDir(), targetID, "tinycld")
	if _, err := os.Stat(targetDir); err != nil {
		failRevert("validate", fmt.Errorf("build %s not retained on disk: %w", targetID, err))
		return
	}
	m, err := loadBuildManifest(targetID)
	if err != nil {
		failRevert("validate", fmt.Errorf("read target manifest: %w", err))
		return
	}

	if err := run.enterTail(); err != nil {
		failRevert("validate", err)
		return
	}
	// Tag before the backup, as rebuildWith does: if the reverted-to build is
	// rolled back, the boot reconciler finds this row by its build id.
	if err := tagInstallLog(app, logRecord, targetID); err != nil {
		jobLogf(job, "WARNING: could not save the build id on the install log (a rollback may not mark it): %v", err)
	}
	// Revert has no build pipeline (the target tree already exists), so it runs
	// its own compressed-but-monotonic scale rather than the rebuild constants.
	emitProgress(job, "Backing up your data", 25, "")
	// Every failure from here until activation leaves this process serving, so
	// each one resumes writes after it has put the database back.
	resumeWrites := pauseWritesForBackup(app)
	restoreDB, err := backupDatabase(run.ctx, filepath.Join(stateBuildsDir(), targetID, "tinycld"))
	if err != nil {
		resumeWrites()
		failRevert("backup", run.cause(err))
		return
	}
	// The last point the terminate can stop the revert: the database is
	// still the one the backup copied.
	if err := run.checkpoint(); err != nil {
		resumeWrites()
		failRevert("backup", err)
		return
	}
	// These pre-activation failures leave the live app serving, so after restoring
	// data.db (which also clears its WAL) we must re-open the pools or the live
	// connection's stale WAL mmap fails its next write. Mirrors restore()/recoverDB
	// in rebuildWith; the post-activation path is rolled back by the supervisor.
	restoreAndRecover := func() {
		defer resumeWrites()
		if e := restoreDB(); e != nil {
			jobLogf(job, "WARNING: revert DB restore failed: %v", e)
			return
		}
		if e := recoverLiveDBAfterExternalWrite(app); e != nil {
			jobLogf(job, "WARNING: revert DB reconnect after restore failed: %v", e)
		}
	}

	emitProgress(job, "Updating your data", 50, "")
	newSet, err := buildMigrationFiles(filepath.Join(stateBuildsDir(), targetID))
	if err != nil {
		restoreAndRecover()
		failRevert("migrate", err)
		return
	}
	applied, err := appliedMigrationFiles(app)
	if err != nil {
		restoreAndRecover()
		failRevert("migrate", err)
		return
	}
	// The retained build we are reverting TO owns the downs that run here — the
	// symlink still points at the outgoing build at this point, so this
	// process's own migrations are the wrong set (see MigrationResolver).
	// sandboxed=false — see rebuild.go's syncMig.
	incoming, err := LoadIncomingMigrations(buildMigrationsDir(filepath.Join(stateBuildsDir(), targetID)), false, BuildJsvmOnInit(app))
	if err != nil {
		restoreAndRecover()
		failRevert("migrate", err)
		return
	}
	jobLogf(job, "loaded %d down migration(s) from the target build (%s)", incoming.Len(), incoming.Dir())
	syncRes, err := syncMigrations(app, applied, newSet, incoming.Resolve)
	if err != nil {
		restoreAndRecover()
		failRevert("migrate", err)
		return
	}
	logSyncResult(job, syncRes)

	emitProgress(job, "Switching to the new version", 80, "")
	if err := activateBuild(targetID); err != nil {
		restoreAndRecover()
		failRevert("activate", err)
		return
	}
	// Re-bootstrap the DB pools after the out-of-band backup + migration access so
	// the registry write + install-log finalize below hit the real tables (see
	// rebuildWith's recoverDB step).
	if err := recoverLiveDBAfterExternalWrite(app); err != nil {
		jobLogf(job, "WARNING: revert recoverDB failed: %v", err)
	}
	// "" — revert is not a user uninstall; keep the disable-on-absence behavior so a
	// package the reverted-to build lacks is disabled, not deleted.
	if err := commitRegistry(app, m, filepath.Join(stateBuildsDir(), targetID), ""); err != nil {
		jobLogf(job, "WARNING: revert commitRegistry failed (reconciles on next boot): %v", err)
	}
	job.Status = "success"
	jobLogf(job, "revert succeeded in %s — restarting onto build %s", monoSince(revertStart), targetID)
	finalizeInstallLog(app, logRecord, "success", "", job.LogLines)
	emitProgress(job, "Restarting", progRestart, "")
	emitComplete(job, "success", "")
	// Revert is also a post-activation success path (schema synced + symlink
	// flipped against the live DB), so it arms the surviving backup the same way
	// the rebuild path does — the supervisor rolls the DB back if the reverted
	// build never becomes ready, and commits the backup once it is.
	restartOntoBuild(run.ctx, app, targetID, false)
}

// runVersionChangeRebuild applies one or more version changes (upgrades or
// downgrades, including the base/core) by folding each change into the current
// member set, then triggering a single rebuild for the whole set.
func runVersionChangeRebuild(run *jobRun, app *pocketbase.PocketBase, job *installjob.Job) {
	logRecord := run.createLog("version_change")
	jobLogf(job, "VERSION CHANGE requested: %d change(s) (job %s)", len(job.Changes), job.ID)
	for _, ch := range job.Changes {
		jobLogf(job, "  change: %s -> %s", ch.Slug, ch.TargetVersion)
	}

	current, err := buildCurrentMemberSet(app)
	if err != nil {
		finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
		_ = failJob(job, "registry", err)
		return
	}
	buildID := newBuildID()
	// Collect every change first and apply them in ONE pass. Folding desiredSet
	// per change would re-mark each already-changed member as FromCurrent, so all
	// but the last change would be silently dropped back to its installed code.
	deltas := make([]setDelta, 0, len(job.Changes))
	for _, ch := range job.Changes {
		reg, err := app.FindFirstRecordByFilter("pkg_registry", "slug = {:s}", map[string]any{"s": ch.Slug})
		if err != nil {
			finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
			_ = failJob(job, "registry", fmt.Errorf("unknown package %q: %w", ch.Slug, err))
			return
		}
		spec, err := specForVersion(reg.GetString("npm_package"), ch.TargetVersion)
		if err != nil {
			finalizeInstallLog(app, logRecord, "failed", err.Error(), job.LogLines)
			_ = failJob(job, "spec", err)
			return
		}
		deltas = append(deltas, setDelta{
			op: "version", slug: registrySlugToMember(ch.Slug), version: ch.TargetVersion, spec: spec,
		})
	}
	m := desiredSetMulti(buildID, current, deltas)
	if err := rebuild(run, app, job, m, logRecord); err != nil {
		job.Status = "failed"
		job.Error = err.Error()
	}
}
