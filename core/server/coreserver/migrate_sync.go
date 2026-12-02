package coreserver

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/installjob"
)

// SyncResult records what a migration sync did.
type SyncResult struct {
	Reverted []string // DOWN migrations run against the outgoing binary
	Pending  []string // UP migrations the NEW binary will apply on boot
	// SkippedUnregistered are migrations the diff flagged for DOWN but that aren't
	// registered in the running binary's core.AppMigrationsOf(app), so they could NOT be
	// reverted (their Down never ran). For core's compiled-in Go migrations this is
	// expected; for a uninstalled PACKAGE's JS migrations it means its tables were
	// left behind — the symptom this surfaces. Logged for diagnosis.
	SkippedUnregistered []string
}

// logSyncResult records the migration diff into the durable job log: exactly
// which migrations were reverted (DOWN, run now against the outgoing binary) and
// which are pending (UP, applied by the new binary on its post-swap boot). When a
// schema-state bug appears post-upgrade, this is the line that says what the
// rebuild changed about the schema.
func logSyncResult(job *installjob.Job, res SyncResult) {
	// Surface skipped (unregistered) DOWN candidates regardless of the rest: for an
	// uninstall these are the dropped package's migrations whose Down never ran, so
	// its tables/data persist — the cause of "I uninstalled it but the tables are
	// still there." Expected for core's compiled-in Go migrations; a problem for a
	// package's JS migrations.
	if len(res.SkippedUnregistered) > 0 {
		jobLogf(job, "migrations SKIPPED (DOWN candidate but not registered in the running binary, %d): %s — their schema is NOT reverted",
			len(res.SkippedUnregistered), strings.Join(res.SkippedUnregistered, ", "))
	}
	switch {
	case len(res.Reverted) == 0 && len(res.Pending) == 0:
		jobLogf(job, "migrations: no schema change (applied set matches the build)")
		return
	default:
		if len(res.Reverted) > 0 {
			jobLogf(job, "migrations DOWN (reverted now, %d): %s", len(res.Reverted), strings.Join(res.Reverted, ", "))
		}
		if len(res.Pending) > 0 {
			jobLogf(job, "migrations UP (applied by the new binary on boot, %d): %s", len(res.Pending), strings.Join(res.Pending, ", "))
		}
	}
}

// syncMigrations brings the live DB toward newSet by running DOWN for every
// migration the new build drops. UP migrations (present in newSet, not yet
// applied) are NOT run here — the freshly-built binary applies them on its
// post-swap boot (PocketBase auto-migrates on start). They are returned in
// Pending for logging/verification.
//
// applied is the current _migrations file set; newSet is the build's set
// (buildMigrationFiles). DOWN runs newest-first; the caller must have taken a
// pb_data backup first so a failure can be rolled back.
//
// The DOWN set is filtered to migrations REGISTERED in the currently-running
// binary (pkgMigrationByFile). The applied set legitimately contains migrations
// this binary can't revert — core's compiled-in Go migrations (e.g.
// normalize_indexes.go) live in core.AppMigrationsOf(app) but are NOT files in
// pb_migrations/, so a raw applied−newSet diff would flag every Go migration as
// "dropped." Those persist across every build and are never reverted by a
// package operation; a file-based newSet can't list them, so we exclude any
// unregistered file from DOWN rather than error on it. (A genuine package
// downgrade's reverted migrations ARE registered — the running binary still has
// their Down closures — so they pass the filter.)
//
// resolver supplies the Down closures (see MigrationResolver): the correct
// source is the INCOMING build's migrations, not the running process's, because
// the revert always happens before the new binary executes. Pass nil to use the
// running binary's registry — correct only when there is no incoming build to
// read from.
func syncMigrations(app core.App, applied, newSet []string, resolver MigrationResolver) (SyncResult, error) {
	// A real build always carries core's migrations, so an empty newSet means the
	// build dir's pb_migrations wasn't populated (generator didn't run / wrong
	// path). Treat it as a build failure — NOT a signal to revert every applied
	// migration, which would tear down the whole schema.
	if len(applied) > 0 && len(newSet) == 0 {
		return SyncResult{}, fmt.Errorf("new build carries no migrations (empty pb_migrations) — refusing to revert %d applied migrations", len(applied))
	}
	candidates := migrationsToRevert(applied, newSet)
	// Resolvability is judged against the SAME resolver that will run the downs,
	// so a migration the incoming build can revert is not skipped merely because
	// the outgoing binary lacks it, and vice versa.
	down := registeredOnlyWith(app, candidates, resolver)
	skipped := unregisteredOnlyWith(app, candidates, resolver)
	up := migrationsToApply(applied, newSet)

	var reverted []string
	if len(down) > 0 {
		r, err := revertNamedMigrations(app, down, resolver)
		if err != nil {
			return SyncResult{Reverted: r, Pending: up, SkippedUnregistered: skipped}, err
		}
		reverted = r
	}
	return SyncResult{Reverted: reverted, Pending: up, SkippedUnregistered: skipped}, nil
}

// purgeUnregisteredPackageRows deletes the _migrations history rows for an
// uninstalled package's migrations that syncMigrations could NOT revert because
// they weren't registered in the running binary (the SkippedUnregistered set).
//
// Why this is needed: an uninstall runs DOWN only for migrations still registered
// in core.AppMigrationsOf(app) (registeredOnly). When the active build no longer carries
// a package's JS migrations (e.g. after a prior failed-install rollback), they're
// unregistered, so their Down is skipped AND their _migrations rows are left
// behind. A later REINSTALL then sees those rows as "already applied" and skips
// the Up entirely — so the package's tables are never (re)created even though the
// install reports success. Clearing the stranded rows lets a reinstall re-run the
// Up cleanly. We only touch rows OWNED by the uninstalled slug (per the migration
// owner map) AND in the skipped set, so no other package's (or core's) history is
// affected.
//
// A ROW IS ONLY PURGED WHEN THE PACKAGE'S SCHEMA IS ACTUALLY GONE. "Down was
// skipped" does not imply "the schema is gone" — it usually implies the
// opposite, since the Down is precisely what would have dropped the
// collections. Purging unconditionally is what took tinycld.org down: the
// boards_* collections survived while their _migrations rows were deleted, so
// the next install re-ran the Up against existing collections and the runner
// died with "The model id is invalid or already exists" before the server could
// bind a port. The rollback could not clear it either, because the DB backup was
// armed AFTER the purge and carried the same contradictory state.
//
// So when any collection owned by the slug is still present, the rows are LEFT
// IN PLACE: history then matches the schema that actually exists, and the
// reinstall correctly skips the Up instead of crashing. Only a package with no
// surviving collections — the genuinely stale rows this purge was written for —
// gets its history cleared, which still unblocks that reinstall.
func purgeUnregisteredPackageRows(app core.App, slug string, skipped []string) ([]string, error) {
	if slug == "" || len(skipped) == 0 {
		return nil, nil
	}
	// Keeping stale rows only delays a reinstall; deleting rows whose schema
	// survives causes a boot crash loop. On an inspection error, prefer the
	// recoverable failure.
	surviving, err := packageCollectionsPresent(app, slug)
	if err != nil {
		return nil, fmt.Errorf("check surviving %s collections before purging migration rows: %w", slug, err)
	}
	if len(surviving) > 0 {
		return nil, fmt.Errorf(
			"refusing to purge %s migration rows: %d of its collection(s) still exist (%s) — deleting the history would make a reinstall re-run their Up and fail with \"already exists\"",
			slug, len(surviving), strings.Join(surviving, ", "))
	}
	owned := make(map[string]bool)
	for _, f := range migrationsForPackage(slug) {
		owned[f] = true
	}
	purged := []string{}
	for _, f := range skipped {
		// Prefer the authoritative owner map; fall back to a slug-substring match on
		// the filename when the map is stale/absent (e.g. the active build already
		// dropped this package), so a deeply-stranded row is still recoverable. The
		// convention is `<ts>_<...slug...>.js`, so requiring the slug in the name
		// avoids touching unrelated files.
		if !owned[f] && !strings.Contains(f, slug) {
			continue
		}
		applied, err := migrationApplied(app, f)
		if err != nil {
			return purged, err
		}
		if !applied {
			continue
		}
		if err := deleteMigrationRow(app, f); err != nil {
			return purged, err
		}
		purged = append(purged, f)
	}
	sort.Strings(purged)
	return purged, nil
}

// packageCollectionsPresent returns the non-system collections that still belong
// to slug, sorted. It is the guard on purging migration history: history may
// only be cleared for a package whose schema is genuinely gone.
//
// Ownership is matched on the collection-name prefix (`boards_projects` for
// `boards`), with `-` normalized to `_` because a slug may be hyphenated while
// SQLite table names are not (google-takeout-import → google_takeout_import).
// The bare slug counts too, for a package with a single same-named collection.
//
// A prefix match can only ever be too BROAD, never too narrow, and that is the
// safe direction here: an extra match means we decline to purge and the operator
// gets a clear error, whereas a miss means deleting history whose schema still
// exists — the crash-loop failure this guard exists to prevent.
func packageCollectionsPresent(app core.App, slug string) ([]string, error) {
	cols, err := app.FindAllCollections()
	if err != nil {
		return nil, err
	}
	normalized := strings.ReplaceAll(slug, "-", "_")
	prefix := normalized + "_"
	var out []string
	for _, c := range cols {
		if c.System {
			continue
		}
		if c.Name == normalized || strings.HasPrefix(c.Name, prefix) {
			out = append(out, c.Name)
		}
	}
	sort.Strings(out)
	return out, nil
}

// unregisteredOnly is the complement of registeredOnly: the files NOT
// registered for app. For an uninstall these are the dropped package's
// migrations whose Down can't run — diagnostic only.
func unregisteredOnly(app core.App, files []string) []string {
	return unregisteredOnlyWith(app, files, nil)
}

// unregisteredOnlyWith is unregisteredOnly against a specific resolver.
func unregisteredOnlyWith(app core.App, files []string, resolver MigrationResolver) []string {
	resolve := resolveWith(app, resolver)
	var out []string
	for _, f := range files {
		if _, ok := resolve(f); !ok {
			out = append(out, f)
		}
	}
	return out
}

// registeredOnly keeps only the migration files registered for app
// (pkgMigrationByFile). Unregistered files can't be reverted by this binary and
// are not this operation's concern.
func registeredOnly(app core.App, files []string) []string {
	return registeredOnlyWith(app, files, nil)
}

// registeredOnlyWith is registeredOnly against a specific resolver — the
// incoming build's migration set, when the caller can read it.
func registeredOnlyWith(app core.App, files []string, resolver MigrationResolver) []string {
	resolve := resolveWith(app, resolver)
	out := files[:0:0]
	for _, f := range files {
		if _, ok := resolve(f); ok {
			out = append(out, f)
		}
	}
	return out
}

// buildMigrationsDir is where a built workspace keeps its JS migrations. Both
// the new-set listing and the incoming-migration load must agree on this path,
// so it has exactly one definition.
func buildMigrationsDir(buildDir string) string {
	return filepath.Join(buildDir, "tinycld", "server", "pb_migrations")
}

// buildMigrationFiles returns the sorted *.js migration filenames a built
// workspace carries, read from <buildDir>/tinycld/server/pb_migrations.
func buildMigrationFiles(buildDir string) ([]string, error) {
	migDir := buildMigrationsDir(buildDir)
	entries, err := os.ReadDir(migDir)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".js") {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out, nil
}

// migrationsToApply returns files present in newSet but not in applied,
// sorted ascending (oldest-first) so UP migrations run in timestamp order.
func migrationsToApply(applied, newSet []string) []string {
	have := make(map[string]bool, len(applied))
	for _, f := range applied {
		have[f] = true
	}
	var out []string
	for _, f := range newSet {
		if !have[f] {
			out = append(out, f)
		}
	}
	sort.Strings(out)
	return out
}

// migrationsToRevert returns files present in applied but absent from newSet,
// sorted descending (newest-first) so DOWN migrations tear down in reverse
// dependency order.
func migrationsToRevert(applied, newSet []string) []string {
	keep := make(map[string]bool, len(newSet))
	for _, f := range newSet {
		keep[f] = true
	}
	var out []string
	for _, f := range applied {
		if !keep[f] {
			out = append(out, f)
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(out)))
	return out
}
