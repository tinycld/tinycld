package coreserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/installjob"
)

// Per-package version change (update or downgrade).
//
// Unlike whole-image build revert (pkg_revert.go), a version change targets ONE
// package's schema by NAME, leaving every other package's data untouched. The
// keystone is pkg_migrate.go's named apply/revert; this file orchestrates the
// file swap + rebuild around it and records the result.
//
// The key enabler: the RUNNING process keeps every migration it registered at
// its own startup in the app's migrations list, regardless of later on-disk file
// changes. So even after we swap a package's files down to an older version
// (removing the newer migration files from disk), the running binary can still
// execute the newer migrations' Down closures. That lets us use ONE ordering for
// both directions:
//
//  1. swap the package's files to the target version (npm pack / git fetch),
//  2. regenerate wiring — rewrites the migration->owner map so
//     migrationsForPackage(slug) reflects the TARGET version's file set,
//  3. diff against the current build's recorded set:
//     upgrade   -> applyNamedMigrations(target minus current)
//     downgrade -> revertNamedMigrations(current minus target)
//     both run against the still-running process's registered closures,
//  4. rebuild the binary so the post-restart process matches the new file set.
//
// The DB is backed up up front and everything rolls back on any failure.

// ---------- handler ----------

var errJobBusy = errors.New("another operation is in progress")

// beginVersionChange is the shared start of a version change for the HTTP
// handler and the upgrade scheduler: validate, gate on compatibility, claim
// the single-flight job, and hand the rebuild to the app's rebuild runner. It
// does not wait for the build: the caller (a request, an auto-upgrade tick)
// returns as soon as the job has started.
func beginVersionChange(app *pocketbase.PocketBase, changes []installjob.VersionChange, trigger string) (*installjob.Job, error) {
	if len(changes) == 0 {
		return nil, errors.New("at least one change is required")
	}
	for _, c := range changes {
		if !slugPattern.MatchString(c.Slug) {
			return nil, fmt.Errorf("invalid package slug: %s", c.Slug)
		}
		if c.TargetVersion == "" {
			return nil, fmt.Errorf("targetVersion is required for %s", c.Slug)
		}
		// Constrain the version charset before it is concatenated into an npm/git
		// install spec. exec.Command uses no shell so this can't *execute*, but a
		// loose value could smuggle an extra arg or option into npm pack / git.
		if !versionTokenPattern.MatchString(c.TargetVersion) {
			return nil, fmt.Errorf("invalid targetVersion for %s: %s", c.Slug, c.TargetVersion)
		}
	}
	if installjob.Running(app) {
		return nil, errJobBusy
	}
	// Pre-flight compat gate. The Versions UI runs the same solve as an
	// advisory check; this is the authoritative refusal, so a direct POST to
	// /versions/apply cannot install an incompatible set.
	if err := checkVersionChangeCompat(app, changes); err != nil {
		return nil, err
	}
	job := installjob.New("version_change", changes[0].Slug, "")
	job.Changes = changes
	job.Trigger = trigger
	if _, ok := installjob.Claim(app, job); !ok {
		return nil, errJobBusy
	}
	if err := rebuildJobsFor(app).start(app, job, func(run *jobRun) { runVersionChangeRebuild(run, app, job) }); err != nil {
		finishJob(job)
		return nil, err
	}
	return job, nil
}

func handleVersionChange(app *pocketbase.PocketBase, re *core.RequestEvent) error {
	var body struct {
		Changes []installjob.VersionChange `json:"changes"`
	}
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil {
		return re.BadRequestError("Invalid request body", err)
	}
	job, err := beginVersionChange(app, body.Changes, "manual")
	if errors.Is(err, errJobBusy) {
		info := map[string]any{}
		if cur := installjob.Current(app); cur != nil {
			info = cur.Info()
		}
		return re.JSON(http.StatusConflict, map[string]any{
			"error":      "Another operation is in progress",
			"currentJob": info,
		})
	}
	if err != nil {
		return re.BadRequestError(err.Error(), err)
	}
	return re.JSON(http.StatusAccepted, map[string]any{"jobId": job.ID})
}

// handleDropReport previews the schema a downgrade of one package to a SPECIFIC
// target version would destroy, so the UI can warn before the operator confirms.
// Request body:
//
//	{ "slug": "<slug>", "targetVersion": "<version>" }
//
// It computes the exact set the downgrade reverts — the current build's package
// migrations minus the migrations the TARGET version ships — by read-only
// `npm pack`-ing the target and listing its pb-migrations dir (no workspace
// mutation). It then dry-reverts that set inside a transaction it rolls back
// (never commits). The response is {droppedCollections, droppedFields}; an empty
// report means no destructive schema change. If targetVersion is omitted (or the
// target can't be fetched), it falls back to the current build's full set — an
// upper bound — so the UI still gets a (conservative) warning.
//
// The fetch runs under the request's context: a client that gives up ends the
// request, which kills npm pack and every process it started.
func handleDropReport(app core.App, re *core.RequestEvent) error {
	var body struct {
		Slug          string `json:"slug"`
		TargetVersion string `json:"targetVersion"`
	}
	if err := json.NewDecoder(re.Request.Body).Decode(&body); err != nil {
		return re.BadRequestError("Invalid request body", err)
	}
	if body.Slug == "" {
		return re.BadRequestError("slug is required", nil)
	}
	if body.TargetVersion != "" && !versionTokenPattern.MatchString(body.TargetVersion) {
		return re.BadRequestError("invalid targetVersion", nil)
	}

	files := currentBuildMigrations(app, body.Slug)
	// Narrow to exactly what the downgrade reverts: current ∖ target. Best-effort
	// — if the target can't be fetched, fall back to the full current set.
	if body.TargetVersion != "" {
		if targetFiles, err := targetMigrationFiles(re.Request.Context(), app, body.Slug, body.TargetVersion); err == nil {
			files = subtractStrings(files, targetFiles)
		} else {
			// Best-effort fallback already in play (reports the conservative
			// full set); nothing pages on this.
			srvLog.Info("drop-report target fetch failed, reporting full set", "err", err)
		}
	}

	// nil resolver — this runs BEFORE any build exists, so there is no incoming
	// migration set to read. The report therefore predicts the drop using the
	// running build's downs; the real revert will use the target build's. That
	// is acceptable for a warning (the set of files is the same either way, and
	// what a down DROPS rarely differs between versions of the same file) but it
	// is why this report is advisory and the revert is authoritative.
	report, err := dryRevertNamedMigrations(app, files, nil)
	if err != nil {
		return re.InternalServerError("Failed to compute drop report", err)
	}
	return re.JSON(http.StatusOK, report)
}

// targetMigrationFiles read-only fetches a package version and returns the
// migration filenames it ships (the basenames in its manifest migrations dir).
// It does NOT touch the workspace — it packs into a temp dir and lists files.
// Every command it runs is bound to ctx.
func targetMigrationFiles(ctx context.Context, app core.App, slug, targetVersion string) ([]string, error) {
	reg, err := app.FindFirstRecordByFilter("pkg_registry", "slug = {:s}",
		map[string]any{"s": slug})
	if err != nil {
		return nil, fmt.Errorf("package %q not in registry", slug)
	}
	spec, err := specForVersion(reg.GetString("npm_package"), targetVersion)
	if err != nil {
		return nil, err
	}

	tmpDir, err := os.MkdirTemp("", "tinycld-droprep-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmpDir)

	if out, err := runCmdContext(ctx, tmpDir, "npm", "pack", spec, "--pack-destination", tmpDir); err != nil {
		return nil, errFromCmd("npm pack", out, err)
	}
	tgz, _ := filepath.Glob(filepath.Join(tmpDir, "*.tgz"))
	if len(tgz) == 0 {
		return nil, fmt.Errorf("no .tgz produced by npm pack %s", spec)
	}
	if _, err := runCmdContext(ctx, tmpDir, "tar", "xzf", tgz[0], "-C", tmpDir); err != nil {
		return nil, fmt.Errorf("untar: %w", err)
	}
	extractDir := filepath.Join(tmpDir, "package")

	migDir, err := targetMigrationsDir(ctx, slug, extractDir)
	if err != nil {
		return nil, err
	}
	if migDir == "" {
		return []string{}, nil // target ships no migrations
	}
	return listMigrationBasenames(filepath.Join(extractDir, migDir)), nil
}

// targetMigrationsDir resolves where a fetched target's migrations live inside
// the extracted tarball, RELATIVE to extractDir. The base/core member is special:
// it is the whole `tinycld` workspace member, so it carries NO root manifest.ts —
// its migrations sit at the fixed nested path core/server/pb_migrations. Trying to
// read them via parseManifestViaNode fails ("No manifest found"), which used to
// make the core drop report fall back to dry-reverting the ENTIRE core migration
// set (and error out), so a core downgrade wrongly reported no data loss. Every
// other package declares its dir through manifest.migrations.directory.
func targetMigrationsDir(ctx context.Context, slug, extractDir string) (string, error) {
	if slug == baseRegistrySlug {
		// The base tarball is the `tinycld` member packed at its own root, so its
		// core migrations sit at core/server/pb_migrations (NOT nested under
		// tinycld/). Matches the `npm notice core/server/pb_migrations/…` layout.
		return filepath.Join("core", "server", "pb_migrations"), nil
	}
	manifest, err := parseManifestViaNodeContext(ctx, extractDir)
	if err != nil {
		return "", fmt.Errorf("parse manifest: %w", err)
	}
	return migrationsDirFromManifest(manifest), nil
}

// listMigrationBasenames returns the file (non-dir) basenames in dir, or an empty
// slice if dir doesn't exist (a target that ships no migrations dir).
func listMigrationBasenames(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []string{}
	}
	files := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			files = append(files, e.Name())
		}
	}
	return files
}

// migrationsDirFromManifest reads manifest.migrations.directory out of RawJSON
// (parsedManifest doesn't surface it as a typed field).
func migrationsDirFromManifest(m *parsedManifest) string {
	mig, ok := m.RawJSON["migrations"].(map[string]any)
	if !ok {
		return ""
	}
	dir, _ := mig["directory"].(string)
	return dir
}

// currentBuildMigrations returns the migration files the given package currently
// owns in the live build, per the generator's migration-owner map.
//
// In the rebuild-from-scratch model there is exactly ONE `current` pkg_build row
// for the whole image, labeled by the single member the last operation changed —
// so the old per-slug `pkg_build` lookup (pkg_slug = {slug} && status='current')
// matched no row for any package other than that last-changed one, and silently
// returned an empty set. That made the drop report wrongly say "nothing will be
// dropped" for every other package (the exact bug this replaces). The owner map
// is the authoritative, per-package source and is correct regardless of which
// member last triggered a build. dryRevertNamedMigrations skips any file that
// isn't actually applied, so returning the full owned set is safe.
func currentBuildMigrations(_ core.App, slug string) []string {
	return migrationsForPackage(slug)
}

// subtractStrings returns the members of a not present in b.
func subtractStrings(a, b []string) []string {
	set := make(map[string]bool, len(b))
	for _, x := range b {
		set[x] = true
	}
	out := make([]string, 0)
	for _, x := range a {
		if !set[x] {
			out = append(out, x)
		}
	}
	return out
}

// ---------- file swap / regen / rebuild helpers ----------
