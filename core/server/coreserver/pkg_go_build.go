package coreserver

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/pocketbase"

	"tinycld.org/core/pkgbuild"
)

// recoverLiveDBAfterExternalWrite re-establishes the live app's SQLite
// connections after a SEPARATE process (the `migrate` subprocess, or the
// `sqlite3 VACUUM INTO` backup) opened pb_data/data.db in WAL mode.
//
// Why this is needed: PocketBase/modernc keep the WAL shared-memory index
// (data.db-shm) mmap'd for the life of the connection pool. When another process
// opens the same WAL database and resets the WAL on close (PocketBase truncate-
// checkpoints, unlinking -wal/-shm), the live server's mmap'd index is left
// pointing at a stale/unlinked inode. The live WRITE connection then validates
// that stale index against the db header on its next write and fails with
// "database disk image is malformed (11)" — even though the on-disk file is
// perfectly intact (reads, served from a separate snapshot, keep working; the
// first post-migrate app.Save is what breaks). This bites only when pb_data is a
// bind-mount/overlay where the unlink-then-recreate isn't transparent to the
// holder of the old mmap, which is exactly the operator's deployment.
//
// app.Bootstrap() tears down and re-opens both DB pools (initDataDB/initAuxDB),
// dropping the stale mmap and re-reading the current WAL index, then reloads the
// cached collections + settings so the rest of the pipeline sees a consistent
// app. It re-fires OnBootstrap hooks, which is acceptable here: the install job
// is mid-flight on a background goroutine, no request is being served against
// these specific writes, and the process restarts moments later anyway.
func recoverLiveDBAfterExternalWrite(app *pocketbase.PocketBase) error {
	srvLog.Info("reconnecting live DB after external WAL access")
	if err := app.Bootstrap(); err != nil {
		return fmt.Errorf("re-bootstrap app DB after migrate: %w", err)
	}
	return nil
}

// checkpointWAL flushes the write-ahead log into the main data.db file. The
// rebuild restart path asks for this process to be replaced immediately after
// the final DB writes (install-log finalize, registry mirror). In WAL mode a
// committed transaction lives in the -wal file until a checkpoint folds it into
// data.db; the next process can open the database before this one closes it
// (an unsupervised restart exits at once, and a supervised one starts the new
// build while this one still runs), so without the checkpoint the new binary
// reads a data.db that's missing those writes (observed: pkg_install_log stuck
// at "running").
// TRUNCATE forces a full checkpoint and resets the WAL so the next process sees
// every committed write. Best-effort: a checkpoint failure is logged, not fatal.
func checkpointWAL(app *pocketbase.PocketBase) {
	if _, err := app.DB().NewQuery("PRAGMA wal_checkpoint(TRUNCATE)").Execute(); err != nil {
		srvLog.Error("WAL checkpoint before restart failed", "err", err)
	}
}

// dbBackupPath / dbArmedMarkerPath are the deterministic locations the armed-
// backup rollback protocol shares with the supervisor (supervise/state.go).
// Both live under statePbDataDir() so they survive the per-build symlink swap.
// The supervisor builds the same paths under its own pb_data dir — keep the
// two in sync.
func dbBackupPath() string      { return filepath.Join(statePbDataDir(), "data.db.backup") }
func dbArmedMarkerPath() string { return filepath.Join(statePbDataDir(), ".db-backup-armed") }

// armDatabaseBackup records the build id that owns the surviving data.db.backup
// just before the rebuild success path asks to be replaced. The backup itself is
// left in place (NOT deleted) so it survives the restart as a rollback snapshot;
// the marker tells the supervisor two things it can't otherwise know: (1) the backup
// is intentionally armed (awaiting a post-boot health verdict), not a stale
// leftover, and (2) which build it predates — so a SIGKILL mid-rebuild leaves an
// unambiguous "restore me if `current` already points past this build" signal.
//
// Why marker-gated rather than just "leave the file": the file alone can't tell
// the supervisor whether the new binary already became ready (commit) or never
// did (rollback). The supervisor deletes BOTH file and marker once the new
// build reports ready ("commit"); restores from the file and clears the marker
// when it never does ("rollback"). Best-effort: a marker write failure is logged, not
// fatal — the rollback restore still works, only the SIGKILL-recovery heuristic
// degrades.
func armDatabaseBackup(buildID string) {
	if _, err := os.Stat(dbBackupPath()); err != nil {
		// No backup on disk (e.g. an uninstall rebuild that never migrated, or a
		// dev run). Nothing to arm; make sure no stale marker lingers.
		_ = os.Remove(dbArmedMarkerPath())
		return
	}
	if err := os.WriteFile(dbArmedMarkerPath(), []byte(buildID), 0o644); err != nil {
		srvLog.Warn("failed to arm DB backup marker (rollback still works; SIGKILL-recovery degraded)", "buildID", buildID, "err", err)
		return
	}
	srvLog.Info("DB backup armed", "buildID", buildID)
}

// backupDatabase snapshots the live DB and returns a restore closure. The DB
// lives under the STATE dir (resolveStateDir()), not the build/binary dir, so
// it persists across the per-build symlink swap. The legacy appDir parameter
// is retained for caller compatibility but no longer used for path resolution.
//
// The VACUUM INTO copy is bound to ctx: the database is unchanged until the
// migration sync after it, so a terminate during the copy stops it, and the
// partial copy is removed.
func backupDatabase(ctx context.Context, _ string) (rollbackFn func() error, err error) {
	dbPath := filepath.Join(statePbDataDir(), "data.db")
	backupPath := dbBackupPath()

	// SQLite's VACUUM INTO refuses to overwrite an existing file ("output file
	// already exists"). A prior install/revert leaves data.db.backup behind, so
	// clear any stale copy before snapshotting.
	if err := os.Remove(backupPath); err != nil && !os.IsNotExist(err) {
		return nil, fmt.Errorf("failed to clear stale backup %s: %w", backupPath, err)
	}

	// Use sqlite3 VACUUM INTO for a consistent snapshot
	out, err := pkgbuild.RunCmdContext(ctx, ".", "sqlite3", dbPath, fmt.Sprintf("VACUUM INTO '%s';", backupPath))
	if err != nil {
		_ = os.Remove(backupPath)
		return nil, fmt.Errorf("database backup failed: %w\n%s", err, out)
	}

	var sizeNote string
	if fi, statErr := os.Stat(backupPath); statErr == nil {
		sizeNote = fmt.Sprintf(" (%.1f MB)", float64(fi.Size())/(1024*1024))
	}
	srvLog.Info("database backed up (restore-on-failure armed)", "path", backupPath, "sizeNote", sizeNote)

	// In-process restore, used ONLY for PRE-activation failures (migrate/activate
	// fail before the symlink swaps). It restores the live DB and disarms — both
	// the backup file and any arm marker — because the live `current` never moved,
	// so there is no post-restart rollback to keep the backup for. The success
	// path deliberately does NOT call this: it leaves the backup ARMED (via
	// armDatabaseBackup) so the supervisor can roll the DB back if the new binary
	// never reports ready (the failure happens in a different process, so it
	// can't be handled here). See supervisor.rollback in supervise/run_unix.go.
	rollbackFn = func() error {
		srvLog.Info("restoring database from backup")
		// Use cp for streaming copy to avoid loading entire DB into memory.
		// Not bound to any ctx: a restore that stopped half way would leave
		// a torn data.db.
		cmd := exec.Command("cp", backupPath, dbPath)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("failed to restore backup: %v\n%s", err, out)
		}
		// The backup is a VACUUM-INTO snapshot (no WAL). Any data.db-wal/-shm next
		// to the live DB belong to the now-overwritten (forward-migrated) file; if
		// left, SQLite would replay those frames over the restored snapshot and
		// silently undo the restore (or trip "disk image is malformed"). Drop them
		// — the caller re-bootstraps the pools (recoverDB) so no live connection is
		// mid-checkpoint against them. Mirrors the supervisor's State.RestoreBackup.
		dbWAL := dbPath + "-wal"
		dbSHM := dbPath + "-shm"
		if err := os.Remove(dbWAL); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("failed to clear stale WAL %s: %w", dbWAL, err)
		}
		if err := os.Remove(dbSHM); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("failed to clear stale SHM %s: %w", dbSHM, err)
		}
		os.Remove(backupPath)
		os.Remove(dbArmedMarkerPath())
		return nil
	}

	return rollbackFn, nil
}
