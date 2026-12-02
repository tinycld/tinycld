package coreserver

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/dbx"
)

// Per-package, named-migration apply/revert.
//
// PocketBase's built-in `migrate` / `migrate down N` operate on the GLOBAL
// migration history by COUNT: `down N` reverses the last N applied migrations in
// reverse order, regardless of which package they belong to. That is exactly
// wrong for per-package version changes — every package's migrations interleave
// by timestamp in one _migrations table, so a count-based step would tear down
// unrelated packages' schema.
//
// Instead we drive a NAMED subset of migrations. core.AppMigrationsOf(app)
// returns every migration registered for the app (core's Go migrations, and
// each .js `migrate(up, down)` the app's jsvm loaded, as callable Go closures)
// as *core.Migration{File, Up, Down, ReapplyCondition}. We look each target file up
// by name, run its own Up/Down inside the same Aux+main transaction nesting the
// stock runner uses, and replicate the _migrations bookkeeping
// (insert {file, applied} / delete by file) ourselves. Because we only ever
// touch the named files for one package, no other package's history or schema is
// affected — there is no count, so there is no interleave hazard.
//
// See core/migrations_runner.go (Up/Down/saveAppliedMigration/saveRevertedMigration)
// in the pinned PocketBase for the patterns mirrored here.

// MigrationResolver maps a migration filename to the migration whose Up/Down
// should run for it. It exists because the app's registered migrations is NOT the right
// source for a REVERT, and the difference is load-bearing:
//
// the app's registered migrations is populated once, at process start, from the migrations
// the RUNNING build carries. A revert, however, always runs in the OUTGOING
// process — every deploy path reverts before the new binary is executing:
//
//   - self-hosted: rebuildWith is backup -> syncMig -> activate -> restart, and
//     activateBuild only renames a symlink. The old binary is still the one
//     running when the downs execute.
//   - managed deployment: the org's process runs the downs and then waits to
//     be killed; the replacement artifact only starts afterwards.
//
// So a Down resolved from the app's registered migrations is the OUTGOING build's Down. When
// a release FIXES a broken down migration, that fix can never run its own
// down — the only copy that executes is the broken one already in memory. It
// fails silently, too: reverting proceeds, the _migrations row is deleted, and
// the operation reports success while the schema change was never reverted.
// (That is the bug behind the boards comment_mentions branch surviving an
// uninstall: two corrected migrations were merged, and neither could run.)
//
// A caller that knows where the INCOMING build's migrations live therefore
// supplies a resolver reading them from there. Callers that genuinely want the
// running build's own migrations — applyNamedMigrations, whose Up belongs to
// the build being installed, which IS this one — pass nil and get
// pkgMigrationByFile.
type MigrationResolver func(file string) (*core.Migration, bool)

// resolveWith returns the resolver to use: the caller's, then the migrations
// registered for app (core's Go migrations and the JS migrations app's jsvm
// loaded).
//
// A caller-supplied resolver is tried FIRST and the app's own migrations
// SECOND. The fallback is not a convenience — an uninstall depends on it. The
// incoming build is by definition the one WITHOUT the removed package, so its
// pb_migrations does not contain that package's files at all; only the
// outgoing build still carries them. Preferring the incoming set gets the
// corrected Down wherever the incoming build ships that file (the bug this
// resolver exists to fix), while falling back keeps a departing package
// revertable at all. Without the fallback every uninstall silently
// reclassifies the package's migrations as unrevertable and leaves its
// collections in place.
func resolveWith(app core.App, resolver MigrationResolver) MigrationResolver {
	own := func(file string) (*core.Migration, bool) { return pkgMigrationByFile(app, file) }
	if resolver == nil {
		return own
	}
	return func(file string) (*core.Migration, bool) {
		if m, ok := resolver(file); ok {
			return m, true
		}
		return own(file)
	}
}

// pkgMigrationByFile returns the migration registered for app with the given
// filename.
func pkgMigrationByFile(app core.App, file string) (*core.Migration, bool) {
	registered := core.AppMigrationsOf(app)
	for _, m := range registered.Items() {
		if m.File == file {
			return m, true
		}
	}
	return nil, false
}

// migrationApplied reports whether a migration filename is recorded in the
// _migrations history table.
func migrationApplied(app core.App, file string) (bool, error) {
	var exists int
	err := app.DB().Select("(1)").
		From(core.DefaultMigrationsTable).
		Where(dbx.HashExp{"file": file}).
		Limit(1).
		Row(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		// No matching row → not applied. This is the only error we treat as a
		// negative result.
		return false, nil
	}
	if err != nil {
		// A real failure (locked/closed DB, cancellation, bad SQL) must surface —
		// swallowing it would make a revert silently skip an applied migration or
		// make an apply double-run.
		return false, fmt.Errorf("check migration %s applied: %w", file, err)
	}
	return exists > 0, nil
}

// applyNamedMigrations runs the Up function of each given migration file that is
// not already applied, in ascending filename order, recording each in the
// _migrations table. It mirrors MigrationsRunner.Up but over a named subset:
// honoring ReapplyCondition and wrapping the whole batch in the aux+main
// transaction nesting so a failure rolls back both the schema change and the
// bookkeeping together. Files with no registered migration are an error — a
// version's recorded migration set must always be resolvable.
func applyNamedMigrations(app core.App, files []string) ([]string, error) {
	ordered := sortedCopy(files)
	applied := []string{}

	err := app.AuxRunInTransaction(func(txApp core.App) error {
		return txApp.RunInTransaction(func(txApp core.App) error {
			for _, file := range ordered {
				m, ok := pkgMigrationByFile(app, file)
				if !ok {
					return fmt.Errorf("apply: migration %q is not registered", file)
				}

				already, err := migrationApplied(txApp, file)
				if err != nil {
					return err
				}
				if already {
					if m.ReapplyCondition == nil {
						continue
					}
					shouldReapply, condErr := m.ReapplyCondition(txApp, nil, file)
					if condErr != nil {
						return condErr
					}
					if !shouldReapply {
						continue
					}
					if delErr := deleteMigrationRow(txApp, file); delErr != nil {
						return delErr
					}
				}

				if m.Up != nil {
					if upErr := m.Up(txApp); upErr != nil {
						return fmt.Errorf("apply migration %s: %w", file, upErr)
					}
				}
				if insErr := insertMigrationRow(txApp, file); insErr != nil {
					return insErr
				}
				applied = append(applied, file)
			}
			return nil
		})
	})
	if err != nil {
		return nil, err
	}
	return applied, nil
}

// revertNamedMigrations runs the Down function of each given migration file that
// is currently applied, in DESCENDING filename order (newest first, so a column
// added by a later migration is dropped before the table an earlier one created),
// deleting each from the _migrations table. Mirrors MigrationsRunner.Down over a
// named subset. An applied file with no registered migration is an error — we
// never silently drop a history row while leaving its schema behind.
//
// resolver decides WHICH build's Down runs; see MigrationResolver for why that
// is not simply the app's registered migrations. Pass nil for the running binary's registry.
func revertNamedMigrations(app core.App, files []string, resolver MigrationResolver) ([]string, error) {
	resolve := resolveWith(app, resolver)
	ordered := sortedCopy(files)
	// descending: revert newest first
	for i, j := 0, len(ordered)-1; i < j; i, j = i+1, j-1 {
		ordered[i], ordered[j] = ordered[j], ordered[i]
	}
	reverted := []string{}

	err := app.AuxRunInTransaction(func(txApp core.App) error {
		return txApp.RunInTransaction(func(txApp core.App) error {
			for _, file := range ordered {
				applied, err := migrationApplied(txApp, file)
				if err != nil {
					return err
				}
				if !applied {
					continue // nothing to revert for this file
				}
				m, ok := resolve(file)
				if !ok {
					return fmt.Errorf("revert: migration %q is not registered", file)
				}
				// A nil Down cannot revert anything, so deleting its history row
				// would assert a revert that never happened: the schema stays, the
				// row says otherwise, and a later reinstall skips the Up because
				// history claims it was never applied. Refuse instead of recording
				// a lie.
				//
				// Reachable in principle: upstream PocketBase's own Go migrations
				// register nil Downs (e.g. migrations/1778828400_normalize_indexes.go).
				// They do not reach here in practice — they are .go files, so a
				// resolver reading a build's pb_migrations never resolves them, and
				// the nil-resolver callers are dry-run drop reports whose file sets
				// come from a package's pb-migrations listing rather than from
				// _migrations. Every JS migration in the ecosystem registers a
				// callable down. So this is a tripwire for a future migration that
				// ships without one, not a live path.
				if m.Down == nil {
					return fmt.Errorf("revert: migration %q has no down function — its schema change cannot be reverted", file)
				}
				if downErr := m.Down(txApp); downErr != nil {
					return fmt.Errorf("revert migration %s: %w", file, downErr)
				}
				if delErr := deleteMigrationRow(txApp, file); delErr != nil {
					return delErr
				}
				reverted = append(reverted, file)
			}
			return nil
		})
	})
	if err != nil {
		return nil, err
	}
	return reverted, nil
}

// ---------- _migrations bookkeeping (replicates the stock runner) ----------

func insertMigrationRow(txApp core.App, file string) error {
	_, err := txApp.DB().Insert(core.DefaultMigrationsTable, dbx.Params{
		"file":    file,
		"applied": time.Now().UnixMicro(),
	}).Execute()
	if err != nil {
		return fmt.Errorf("record applied migration %s: %w", file, err)
	}
	return nil
}

func deleteMigrationRow(txApp core.App, file string) error {
	_, err := txApp.DB().Delete(core.DefaultMigrationsTable, dbx.HashExp{"file": file}).Execute()
	if err != nil {
		return fmt.Errorf("record reverted migration %s: %w", file, err)
	}
	return nil
}

func sortedCopy(files []string) []string {
	out := make([]string, len(files))
	copy(out, files)
	sort.Strings(out)
	return out
}

// ---------- downgrade drop report ----------

// DropReport describes the schema a downgrade would destroy, so the UI can warn
// the operator before they confirm. droppedCollections are collections that
// exist now but would not after the revert; droppedFields are fields removed
// from collections that survive.
type DropReport struct {
	DroppedCollections []string       `json:"droppedCollections"`
	DroppedFields      []DroppedField `json:"droppedFields"`
}

type DroppedField struct {
	Collection string `json:"collection"`
	Field      string `json:"field"`
}

// errDryRollback is the sentinel that unwinds the dry-run transaction after the
// schema has been stepped down and snapshotted, so the revert is never committed.
var errDryRollback = errors.New("pkg_migrate: dry-run rollback")

// dryRevertNamedMigrations reports what a real revert of the given files would
// drop, WITHOUT committing anything. It snapshots the current collection/field
// shape, runs the Down functions inside a transaction, snapshots again, diffs,
// then forces the transaction to roll back via errDryRollback. The live schema
// is unchanged on return.
//
// Diffing the whole collection set (rather than only slug-prefixed collections)
// keeps the report correct for packages whose collections don't share a naming
// prefix — we compare the actual before/after worlds.
//
// resolver must be the SAME one the real revert will use, or the report
// describes a revert that is not the one about to run.
func dryRevertNamedMigrations(app core.App, files []string, resolver MigrationResolver) (DropReport, error) {
	resolve := resolveWith(app, resolver)
	var report DropReport

	ordered := sortedCopy(files)
	for i, j := 0, len(ordered)-1; i < j; i, j = i+1, j-1 {
		ordered[i], ordered[j] = ordered[j], ordered[i]
	}

	txErr := app.AuxRunInTransaction(func(txApp core.App) error {
		return txApp.RunInTransaction(func(txApp core.App) error {
			before, err := collectionFieldSnapshot(txApp)
			if err != nil {
				return err
			}

			for _, file := range ordered {
				applied, err := migrationApplied(txApp, file)
				if err != nil {
					return err
				}
				if !applied {
					continue
				}
				m, ok := resolve(file)
				if !ok {
					return fmt.Errorf("dry-revert: migration %q is not registered", file)
				}
				// Mirrors the real revert's refusal, so the drop report surfaces
				// an unrevertable migration at report time rather than letting the
				// operator confirm a downgrade that will then abort.
				if m.Down == nil {
					return fmt.Errorf("dry-revert: migration %q has no down function — its schema change cannot be reverted", file)
				}
				if downErr := m.Down(txApp); downErr != nil {
					return fmt.Errorf("dry-revert migration %s: %w", file, downErr)
				}
			}

			after, err := collectionFieldSnapshot(txApp)
			if err != nil {
				return err
			}
			report = diffSnapshots(before, after)

			// Never commit a dry run.
			return errDryRollback
		})
	})
	if txErr != nil && !errors.Is(txErr, errDryRollback) {
		return DropReport{}, txErr
	}
	return report, nil
}

// collectionFieldSnapshot maps each base/auth/view collection name to the set of
// its field names. System collections (e.g. _migrations, _superusers) are
// excluded — a package downgrade is never expected to touch them and they would
// only add noise to the report.
func collectionFieldSnapshot(app core.App) (map[string]map[string]bool, error) {
	cols, err := app.FindAllCollections()
	if err != nil {
		return nil, err
	}
	snap := make(map[string]map[string]bool, len(cols))
	for _, c := range cols {
		if c.System {
			continue
		}
		fields := make(map[string]bool, len(c.Fields))
		for _, f := range c.Fields {
			fields[f.GetName()] = true
		}
		snap[c.Name] = fields
	}
	return snap, nil
}

// diffSnapshots reports what exists in before but not after: whole collections
// gone, and fields gone from surviving collections.
func diffSnapshots(before, after map[string]map[string]bool) DropReport {
	report := DropReport{
		DroppedCollections: []string{},
		DroppedFields:      []DroppedField{},
	}
	beforeNames := make([]string, 0, len(before))
	for name := range before {
		beforeNames = append(beforeNames, name)
	}
	sort.Strings(beforeNames)

	for _, name := range beforeNames {
		afterFields, stillExists := after[name]
		if !stillExists {
			report.DroppedCollections = append(report.DroppedCollections, name)
			continue
		}
		fieldNames := make([]string, 0, len(before[name]))
		for f := range before[name] {
			fieldNames = append(fieldNames, f)
		}
		sort.Strings(fieldNames)
		for _, f := range fieldNames {
			if !afterFields[f] {
				report.DroppedFields = append(report.DroppedFields, DroppedField{Collection: name, Field: f})
			}
		}
	}
	return report
}
