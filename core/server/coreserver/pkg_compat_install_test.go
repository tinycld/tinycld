package coreserver

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/installjob"
)

// installRegistryRow inserts a pkg_registry row at the given version so
// checkInstallCompat resolves it as installed.
func installRegistryRow(t *testing.T, app core.App, slug, version string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		t.Fatalf("find pkg_registry: %v", err)
	}
	rec := core.NewRecord(col)
	rec.Set("slug", slug)
	rec.Set("version", version)
	rec.Set("status", "installed")
	if err := app.Save(rec); err != nil {
		t.Fatalf("save registry row %s: %v", slug, err)
	}
}

// A package with no peerVersions installs regardless of what else is present.
func TestCheckInstallCompat_NoPeerVersions(t *testing.T) {
	app := newRegistryOnlyApp(t)
	m := &parsedManifest{Slug: "todo", Version: "1.0.0"}
	if err := checkInstallCompat(app, m); err != nil {
		t.Fatalf("expected no error for peerVersions-less package, got %v", err)
	}
}

// The sprockets-slots case: a peer requirement on an ABSENT package must fail the
// install up front (the bug — it used to install and roll its migration back).
func TestCheckInstallCompat_MissingDependencyFails(t *testing.T) {
	app := newRegistryOnlyApp(t)
	m := &parsedManifest{
		Slug:         "sprockets-slots",
		Version:      "0.1.0",
		PeerVersions: map[string]string{"sprockets": "^0.1.0"},
	}
	err := checkInstallCompat(app, m)
	if err == nil {
		t.Fatal("expected a compat error when sprockets is not installed, got nil")
	}
	if !strings.Contains(err.Error(), "sprockets") || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("error should name the missing dependency and say it's not installed, got: %v", err)
	}
}

// With the dependency present and in range, the install passes the gate.
func TestCheckInstallCompat_SatisfiedDependencyPasses(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "sprockets", "0.1.0")
	m := &parsedManifest{
		Slug:         "sprockets-slots",
		Version:      "0.1.0",
		PeerVersions: map[string]string{"sprockets": "^0.1.0"},
	}
	if err := checkInstallCompat(app, m); err != nil {
		t.Fatalf("expected no error when sprockets 0.1.0 satisfies ^0.1.0, got %v", err)
	}
}

// A present-but-out-of-range dependency must fail, and the error must report the
// version actually found (not "not installed").
func TestCheckInstallCompat_OutOfRangeDependencyFails(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "sprockets", "0.2.0")
	m := &parsedManifest{
		Slug:         "sprockets-slots",
		Version:      "0.1.0",
		PeerVersions: map[string]string{"sprockets": "^0.1.0"},
	}
	err := checkInstallCompat(app, m)
	if err == nil {
		t.Fatal("expected a compat error when sprockets 0.2.0 violates ^0.1.0, got nil")
	}
	if !strings.Contains(err.Error(), "0.2.0") {
		t.Fatalf("error should report the found version 0.2.0, got: %v", err)
	}
}

func TestCompatError_NilForEmpty(t *testing.T) {
	if err := compatError(nil); err != nil {
		t.Fatalf("compatError(nil) = %v, want nil", err)
	}
	if err := compatError([]compatViolation{}); err != nil {
		t.Fatalf("compatError(empty) = %v, want nil", err)
	}
}

// registryRowWithManifest inserts a pkg_registry row carrying a manifest_json
// blob, so solveRegistryCompat resolves its peerVersions.
func registryRowWithManifest(t *testing.T, app core.App, slug, version, manifestJSON string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		t.Fatalf("find pkg_registry: %v", err)
	}
	rec := core.NewRecord(col)
	rec.Set("slug", slug)
	rec.Set("version", version)
	rec.Set("status", "installed")
	rec.Set("manifest_json", manifestJSON)
	if err := app.Save(rec); err != nil {
		t.Fatalf("save registry row %s: %v", slug, err)
	}
}

// The apply pre-flight gate: a proposed core change that violates an installed
// package's declared range must be refused before any job is created.
func TestCheckVersionChangeCompat_RefusesViolatingChange(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "core", "0.0.4")
	registryRowWithManifest(t, app, "gizmos", "1.0.0",
		`{"peerVersions":{"@tinycld/core":">=0.0.4 <0.1.0"}}`)

	err := checkVersionChangeCompat(app, []installjob.VersionChange{{Slug: "core", TargetVersion: "0.5.0"}})
	if err == nil {
		t.Fatal("expected the gate to refuse core 0.5.0 against gizmos's >=0.0.4 <0.1.0")
	}
	for _, want := range []string{"gizmos", ">=0.0.4 <0.1.0", "0.5.0"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error should name %q, got: %v", want, err)
		}
	}
}

// A compatible change passes the same gate (positive control).
func TestCheckVersionChangeCompat_AllowsCompatibleChange(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "core", "0.0.4")
	registryRowWithManifest(t, app, "gizmos", "1.0.0",
		`{"peerVersions":{"@tinycld/core":">=0.0.4 <0.1.0"}}`)

	if err := checkVersionChangeCompat(app, []installjob.VersionChange{{Slug: "core", TargetVersion: "0.0.9"}}); err != nil {
		t.Fatalf("expected core 0.0.9 to satisfy >=0.0.4 <0.1.0, got %v", err)
	}
}

// A set that moves core past an installed package's bounded range AND moves that
// package too must pass: the installed manifest's range belongs to the version
// being replaced. This is the 0.6.3 -> 0.7.0 release that every feature blocked.
func TestCheckVersionChangeCompat_IgnoresReplacedPackagesRequirements(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "core", "0.6.3")
	registryRowWithManifest(t, app, "gizmos", "1.0.0",
		`{"peerVersions":{"@tinycld/core":">=0.6.3 <0.7.0"}}`)

	err := checkVersionChangeCompat(app, []installjob.VersionChange{
		{Slug: "core", TargetVersion: "0.7.0"},
		{Slug: "gizmos", TargetVersion: "1.1.0"},
	})
	if err != nil {
		t.Fatalf("expected gizmos's replaced range not to block the set, got %v", err)
	}
}

// In the same set, a package the set leaves untouched still constrains it.
func TestCheckVersionChangeCompat_UntouchedPackageStillBlocks(t *testing.T) {
	app := newRegistryOnlyApp(t)
	installRegistryRow(t, app, "core", "0.6.3")
	registryRowWithManifest(t, app, "gizmos", "1.0.0",
		`{"peerVersions":{"@tinycld/core":">=0.6.3 <0.7.0"}}`)
	registryRowWithManifest(t, app, "widgets", "2.0.0",
		`{"peerVersions":{"@tinycld/core":">=0.6.3 <0.7.0"}}`)

	err := checkVersionChangeCompat(app, []installjob.VersionChange{
		{Slug: "core", TargetVersion: "0.7.0"},
		{Slug: "gizmos", TargetVersion: "1.1.0"},
	})
	if err == nil {
		t.Fatal("expected widgets, left at 2.0.0, to refuse core 0.7.0")
	}
	if !strings.Contains(err.Error(), "widgets") || strings.Contains(err.Error(), "gizmos") {
		t.Fatalf("error should name widgets only, got: %v", err)
	}
}
