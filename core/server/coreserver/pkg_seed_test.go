package coreserver

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

// TestSyncBundledPackagesPersistsManifestJSON is the regression guard for the
// compatibility-solver no-op bug: SyncBundledPackages must write manifest_json
// (carrying peerVersions) onto bundled rows, so the solver has constraints to
// check. Without it, every bundled package has empty peerVersions and the
// solver silently never blocks anything.
func TestSyncBundledPackagesPersistsManifestJSON(t *testing.T) {
	app := newRegistryOnlyApp(t)

	// Write a bundled-packages.json in cwd (findBundledPackagesJSON checks it
	// first) and restore cwd after.
	dir := t.TempDir()
	rows := []bundledPackage{
		{
			Name:    "Gizmos",
			Slug:    "gizmos",
			Version: "1.2.0",
			ManifestJSON: mustJSON(t, map[string]any{
				"slug":         "gizmos",
				"version":      "1.2.0",
				"peerVersions": map[string]string{"@tinycld/core": ">=2.1 <3"},
			}),
		},
	}
	writeBundledJSON(t, dir, rows)
	withCwd(t, dir)

	SyncBundledPackages(app)

	rec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatalf("gizmos row not seeded: %v", err)
	}
	got := rec.GetString("manifest_json")
	if got == "" {
		t.Fatal("manifest_json was not persisted — compat solver would see no peerVersions")
	}
	peers := peerVersionsFromManifest(got)
	if peers["@tinycld/core"] != ">=2.1 <3" {
		t.Errorf("peerVersions not round-tripped through seed: got %v", peers)
	}

	// And re-syncing (update branch) must keep manifest_json set.
	SyncBundledPackages(app)
	rec2, _ := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if rec2.GetString("manifest_json") == "" {
		t.Error("manifest_json lost on re-sync (update branch)")
	}
}

// TestSyncBundledPackagesSeedsSourceAsNpmPackage guards the bundled-feature
// upgrade unlock: a bundled row's `source` git spec must land in npm_package so
// version discovery + the version-change pipeline treat it like an installed
// package. A row with no source must stay spec-less.
func TestSyncBundledPackagesSeedsSourceAsNpmPackage(t *testing.T) {
	app := newRegistryOnlyApp(t)
	dir := t.TempDir()
	rows := []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.2.0", Source: "github:tinycld/gizmos"},
		{Name: "Doodads", Slug: "doodads", Version: "0.0.4"}, // no source -> spec-less
	}
	writeBundledJSON(t, dir, rows)
	withCwd(t, dir)

	SyncBundledPackages(app)

	gizmos, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatalf("gizmos row not seeded: %v", err)
	}
	if got := gizmos.GetString("npm_package"); got != "github:tinycld/gizmos" {
		t.Errorf("gizmos npm_package = %q, want github:tinycld/gizmos", got)
	}
	contactsRec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'doodads'", nil)
	if err != nil {
		t.Fatalf("doodads row not seeded: %v", err)
	}
	if got := contactsRec.GetString("npm_package"); got != "" {
		t.Errorf("doodads npm_package = %q, want empty (no source -> spec-less)", got)
	}
}

// TestSyncBundledPackages_CoreHasSourceAndServer guards that core flows through
// the generic seed path: now that the generator emits core's row with a `source`
// git spec and hasServer:true, seeding must land npm_package + has_server on the
// `core` row with no slug-specific branching — so the base upgrades like any
// other bundled package.
func TestSyncBundledPackages_CoreHasSourceAndServer(t *testing.T) {
	app := newRegistryOnlyApp(t)
	addHasServerField(t, app)
	dir := t.TempDir()
	rows := []bundledPackage{
		{Name: "TinyCld Base", Slug: "core", Version: "0.0.4", HasServer: true, Source: "github:tinycld/tinycld"},
	}
	writeBundledJSON(t, dir, rows)
	withCwd(t, dir)

	SyncBundledPackages(app)

	rec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'core'", nil)
	if err != nil {
		t.Fatalf("core row missing: %v", err)
	}
	if got := rec.GetString("npm_package"); got != "github:tinycld/tinycld" {
		t.Fatalf("core npm_package = %q, want github:tinycld/tinycld", got)
	}
	if !rec.GetBool("has_server") {
		t.Fatalf("core has_server = false, want true")
	}
}

// TestSyncBundledPackagesBackfillDoesNotClobberPinnedSpec verifies the update
// branch only backfills npm_package when empty: an in-app upgrade that pinned a
// `#<tag>` ref (or any prior spec) must survive a re-sync, so a redeploy can't
// silently drop the resolved source back to the bare default.
func TestSyncBundledPackagesBackfillDoesNotClobberPinnedSpec(t *testing.T) {
	app := newRegistryOnlyApp(t)
	dir := t.TempDir()
	rows := []bundledPackage{{Name: "Gizmos", Slug: "gizmos", Version: "1.2.0", Source: "github:tinycld/gizmos"}}
	writeBundledJSON(t, dir, rows)
	withCwd(t, dir)

	// First sync backfills the bare source.
	SyncBundledPackages(app)
	gizmos, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatalf("gizmos row not seeded: %v", err)
	}
	// Simulate an in-app upgrade pinning a tag.
	gizmos.Set("npm_package", "github:tinycld/gizmos#v1.3.0")
	if err := app.Save(gizmos); err != nil {
		t.Fatal(err)
	}

	// Re-sync (update branch) must leave the pinned spec alone.
	SyncBundledPackages(app)
	mail2, _ := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if got := mail2.GetString("npm_package"); got != "github:tinycld/gizmos#v1.3.0" {
		t.Errorf("re-sync clobbered pinned spec: got %q", got)
	}
}

// TestUpsertPkgRegistryPreservesBundledStatus guards that an in-app version
// change of a bundled feature keeps status=bundled (so the uninstall guard still
// blocks it), while a non-bundled row still promotes to installed.
func TestUpsertPkgRegistryPreservesBundledStatus(t *testing.T) {
	app := newRegistryOnlyApp(t)
	col, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		t.Fatalf("pkg_registry collection not found: %v", err)
	}

	// A bundled row being upgraded.
	bundled := core.NewRecord(col)
	bundled.Set("slug", "gizmos")
	bundled.Set("version", "1.0.0")
	bundled.Set("status", "bundled")
	if err := app.Save(bundled); err != nil {
		t.Fatal(err)
	}
	// An available row being installed.
	avail := core.NewRecord(col)
	avail.Set("slug", "doodads")
	avail.Set("version", "")
	avail.Set("status", "available")
	if err := app.Save(avail); err != nil {
		t.Fatal(err)
	}

	mailManifest := &parsedManifest{Slug: "gizmos", Version: "1.1.0", Nav: &manifestNav{}}
	if err := upsertPkgRegistry(app, mailManifest,
		"github:tinycld/gizmos#v1.1.0", []byte(`{"slug":"gizmos"}`)); err != nil {
		t.Fatalf("upsert gizmos: %v", err)
	}
	contactsManifest := &parsedManifest{Slug: "doodads", Version: "0.5.0", Nav: &manifestNav{}}
	if err := upsertPkgRegistry(app, contactsManifest,
		"@tinycld/doodads@0.5.0", []byte(`{"slug":"doodads"}`)); err != nil {
		t.Fatalf("upsert doodads: %v", err)
	}

	gizmos, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatalf("gizmos row not found: %v", err)
	}
	if got := gizmos.GetString("status"); got != "bundled" {
		t.Errorf("bundled gizmos status = %q after upgrade, want bundled", got)
	}
	doodads, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'doodads'", nil)
	if err != nil {
		t.Fatalf("doodads row not found: %v", err)
	}
	if got := doodads.GetString("status"); got != "installed" {
		t.Errorf("available doodads status = %q after install, want installed", got)
	}
}

// A slot-only / settings-only contributor declares no nav. upsertPkgRegistry
// must not deref a nil m.Nav (it once panicked here) and should record an empty
// icon + nav_order 0.
func TestUpsertPkgRegistryNavless(t *testing.T) {
	app := newRegistryOnlyApp(t)

	navless := &parsedManifest{
		Name: "Sprockets Slots", Slug: "sprockets-slots", Version: "0.1.0",
		Description: "Adds booking pages to the sprockets sidebar",
		// Nav intentionally nil.
	}
	if err := upsertPkgRegistry(app, navless,
		"github:acme/tinycld-sprockets-slots", []byte(`{"slug":"sprockets-slots"}`)); err != nil {
		t.Fatalf("upsert navless: %v", err)
	}

	rec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'sprockets-slots'", nil)
	if err != nil {
		t.Fatalf("navless row not found: %v", err)
	}
	if got := rec.GetString("icon"); got != "" {
		t.Errorf("navless icon = %q, want empty", got)
	}
	if got := rec.GetInt("nav_order"); got != 0 {
		t.Errorf("navless nav_order = %d, want 0", got)
	}
	if got := rec.GetString("status"); got != "installed" {
		t.Errorf("navless status = %q, want installed", got)
	}
}

// ---- helpers ----

func newRegistryOnlyApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(func() { app.Cleanup() })
	addPkgRegistryWithManifest(t, app)
	return app
}

// addHasServerField backfills the has_server bool onto the test pkg_registry
// collection. The shared addPkgRegistryWithManifest helper omits it (the older
// seed tests never asserted on it), so PocketBase would silently drop the value
// SyncBundledPackages writes. The real migration (create_pkg_registry) defines
// has_server, so adding it here just matches production schema.
func addHasServerField(t *testing.T, app *tests.TestApp) {
	t.Helper()
	c, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		t.Fatalf("find pkg_registry: %v", err)
	}
	c.Fields.Add(&core.BoolField{Name: "has_server"})
	if err := app.Save(c); err != nil {
		t.Fatalf("add has_server field: %v", err)
	}
}

func writeBundledJSON(t *testing.T, dir string, rows []bundledPackage) {
	t.Helper()
	data, err := json.MarshalIndent(rows, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bundled-packages.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func withCwd(t *testing.T, dir string) {
	t.Helper()
	prev, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chdir(prev) })
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// TestFindBundledPackagesJSONPrefersServerCopy is the regression guard for the
// stale-shadowing outage: an in-app install regenerates ONLY
// server/bundled-packages.json (pkgbuild assemble → `pnpm run
// packages:generate`), while the sibling copy next to the binary is written just
// once at image-build time (Dockerfile / deploy/bare-metal/build.sh). When the
// loader preferred the sibling copy, every in-app install read a frozen
// pre-install file, so SyncBundledPackages never saw the newly installed slug
// and never created its pkg_registry row — the package installed correctly in
// every other respect but stayed invisible in the UI.
//
// server/ is the generator's output and therefore the source of truth; the
// sibling copy is a derived fallback for layouts where server/ isn't reachable.
// Resolution order must follow that, so the fresher file always wins.
func TestFindBundledPackagesJSONPrefersServerCopy(t *testing.T) {
	dir := t.TempDir()
	serverDir := filepath.Join(dir, "server")
	if err := os.MkdirAll(serverDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// The stale sibling copy: what the baked image shipped, missing `gadgets`.
	writeBundledJSON(t, dir, []bundledPackage{{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"}})
	// The freshly generated copy an in-app install just rewrote.
	writeBundledJSON(t, serverDir, []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"},
		{Name: "Gadgets", Slug: "gadgets", Version: "0.3.0"},
	})
	withCwd(t, dir)

	got := findBundledPackagesJSON()

	data, err := os.ReadFile(got)
	if err != nil {
		t.Fatalf("read resolved path %q: %v", got, err)
	}
	var rows []bundledPackage
	if err := json.Unmarshal(data, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 {
		t.Fatalf("resolved %q with %d package(s); want the 2-package server/ copy — the stale sibling shadowed the generator's output", got, len(rows))
	}
}

// TestSyncBundledPackagesCreatesRowForNewSlug pins the outage's user-visible
// symptom end to end: a package present in bundled-packages.json but absent from
// pkg_registry must get a row created on boot. This is the path that would have
// re-registered boards on its own had the loader read the fresh file.
func TestSyncBundledPackagesCreatesRowForNewSlug(t *testing.T) {
	app := newRegistryOnlyApp(t)

	dir := t.TempDir()
	serverDir := filepath.Join(dir, "server")
	if err := os.MkdirAll(serverDir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeBundledJSON(t, dir, []bundledPackage{{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"}})
	writeBundledJSON(t, serverDir, []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"},
		{Name: "Gadgets", Slug: "gadgets", Version: "0.3.0", Icon: "kanban"},
	})
	withCwd(t, dir)

	SyncBundledPackages(app)

	rec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = {:slug}", map[string]any{"slug": "gadgets"})
	if err != nil {
		t.Fatalf("no pkg_registry row for gadgets after sync: %v", err)
	}
	if got := rec.GetString("status"); got != "bundled" {
		t.Errorf("status = %q, want %q", got, "bundled")
	}
	if got := rec.GetString("version"); got != "0.3.0" {
		t.Errorf("version = %q, want %q", got, "0.3.0")
	}
}

// A bundled package the owner disabled must stay disabled across boots.
// SyncBundledPackages used to flip it back to bundled, so every restart
// undid the owner's choice.
func TestSyncBundledPackagesKeepsOwnerDisabledRow(t *testing.T) {
	app := newRegistryOnlyApp(t)
	dir := t.TempDir()
	writeBundledJSON(t, dir, []bundledPackage{{Name: "Cogs", Slug: "cogs", Version: "1.0.0"}})
	withCwd(t, dir)

	SyncBundledPackages(app)
	rec, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'cogs'", nil)
	if err != nil {
		t.Fatal(err)
	}
	rec.Set("status", "disabled")
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	SyncBundledPackages(app)

	after, _ := app.FindFirstRecordByFilter("pkg_registry", "slug = 'cogs'", nil)
	if got := after.GetString("status"); got != "disabled" {
		t.Fatalf("status after re-sync = %q, want disabled", got)
	}
}

// TestLoadBundledPackagesFallsBackToEmbedded pins the single-binary path: the
// binary runs from any cwd with no source tree beside it, so with no file on
// disk the seed rows must come from the copy compiled into the build.
// Without it a standalone install seeds no pkg_registry rows at all, and the
// setup wizard's Apps step and the app rail are both empty.
func TestLoadBundledPackagesFallsBackToEmbedded(t *testing.T) {
	withCwd(t, t.TempDir())
	prev := embeddedBundledPackages
	t.Cleanup(func() { embeddedBundledPackages = prev })
	embeddedBundledPackages = []byte(mustJSON(t, []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"},
	}))

	rows, err := loadBundledPackages()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Slug != "gizmos" {
		t.Fatalf("got %+v; want the embedded gizmos row", rows)
	}
}

// A file on disk is the generator's fresher output (an in-app install rewrites
// it), so it must still win over the copy baked in at build time.
func TestLoadBundledPackagesPrefersDiskOverEmbedded(t *testing.T) {
	dir := t.TempDir()
	writeBundledJSON(t, dir, []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"},
		{Name: "Gadgets", Slug: "gadgets", Version: "0.3.0"},
	})
	withCwd(t, dir)
	prev := embeddedBundledPackages
	t.Cleanup(func() { embeddedBundledPackages = prev })
	embeddedBundledPackages = []byte(mustJSON(t, []bundledPackage{
		{Name: "Gizmos", Slug: "gizmos", Version: "1.0.0"},
	}))

	rows, err := loadBundledPackages()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 {
		t.Fatalf("got %d row(s); want the 2-package disk copy", len(rows))
	}
}
