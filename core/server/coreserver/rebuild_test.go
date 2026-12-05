package coreserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/installjob"
)

func TestRebuildManifest_RoundTrip(t *testing.T) {
	m := RebuildManifest{
		BuildID: "build-1234",
		Members: []MemberSpec{
			{Slug: "tinycld", Version: "1.2.0", Spec: "git+https://github.com/tinycld/tinycld#v1.2.0"},
			{Slug: "gizmos", Version: "0.3.1", Spec: "@tinycld/gizmos@0.3.1"},
		},
	}
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	var got RebuildManifest
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got.BuildID != "build-1234" || len(got.Members) != 2 {
		t.Fatalf("round-trip mismatch: %+v", got)
	}
	if got.Members[1].Slug != "gizmos" || got.Members[1].Spec != "@tinycld/gizmos@0.3.1" {
		t.Fatalf("member mismatch: %+v", got.Members[1])
	}
}

func TestRebuildManifest_MemberBySlug(t *testing.T) {
	m := RebuildManifest{Members: []MemberSpec{{Slug: "gizmos"}, {Slug: "trinkets"}}}
	if ms, ok := m.MemberBySlug("trinkets"); !ok || ms.Slug != "trinkets" {
		t.Fatalf("MemberBySlug(trinkets) failed: %+v ok=%v", ms, ok)
	}
	if _, ok := m.MemberBySlug("absent"); ok {
		t.Fatal("MemberBySlug(absent) should be !ok")
	}
}

func setRegistryRow(t *testing.T, app core.App, slug, status, version, npmPkg string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.Set("slug", slug)
	r.Set("status", status)
	r.Set("version", version)
	r.Set("npm_package", npmPkg)
	if err := app.Save(r); err != nil {
		t.Fatalf("save registry row %s: %v", slug, err)
	}
}

func TestBuildCurrentMemberSet_MapsCoreToTinycld(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "gizmos", "installed", "0.3.1", "@tinycld/gizmos@0.3.1")
	setRegistryRow(t, app, "trinkets", "available", "0.1.0", "@tinycld/trinkets@0.1.0") // excluded

	set, err := buildCurrentMemberSet(app)
	if err != nil {
		t.Fatal(err)
	}
	bySlug := map[string]MemberSpec{}
	for _, ms := range set {
		bySlug[ms.Slug] = ms
	}
	if _, ok := bySlug["tinycld"]; !ok {
		t.Fatal("core row should map to tinycld member")
	}
	if _, ok := bySlug["gizmos"]; !ok {
		t.Fatal("installed gizmos missing")
	}
	if _, ok := bySlug["trinkets"]; ok {
		t.Fatal("available trinkets should be excluded")
	}
}

// A bundled app the owner hid is "disabled" but its code is still part of
// the build: an install, upgrade or uninstall of another package must keep
// it, or re-enabling it later points at code the rebuild dropped.
func TestBuildCurrentMemberSet_KeepsHiddenBundledApp(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	dir := t.TempDir()
	writeBundledJSON(t, dir, []bundledPackage{{Name: "Widgets", Slug: "widgets", Version: "1.0.0"}})
	withCwd(t, dir)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "widgets", "disabled", "1.0.0", "@acme/widgets@1.0.0")
	setRegistryRow(t, app, "gadgets", "disabled", "0.1.0", "@acme/gadgets@0.1.0")

	set, err := buildCurrentMemberSet(app)
	if err != nil {
		t.Fatal(err)
	}
	bySlug := map[string]MemberSpec{}
	for _, ms := range set {
		bySlug[ms.Slug] = ms
	}
	if _, ok := bySlug["widgets"]; !ok {
		t.Fatal("hidden bundled widgets was dropped from the member set")
	}
	if _, ok := bySlug["gadgets"]; ok {
		t.Fatal("a disabled row that is not bundled has no code in the build")
	}
}

// Rebuilding with a hidden bundled app in the manifest must not show it again.
func TestCommitRegistry_KeepsHiddenBundledAppHidden(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	dir := t.TempDir()
	writeBundledJSON(t, dir, []bundledPackage{{Name: "Widgets", Slug: "widgets", Version: "1.0.0"}})
	withCwd(t, dir)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "widgets", "disabled", "1.0.0", "@acme/widgets@1.0.0")

	m := RebuildManifest{
		BuildID: "build-h",
		Members: []MemberSpec{
			{Slug: "tinycld", Version: "1.0.0", Spec: "git+https://x/tinycld", FromCurrent: true},
			{Slug: "widgets", Version: "1.0.0", Spec: "@acme/widgets@1.0.0", FromCurrent: true},
		},
	}
	if err := commitRegistry(app, m, t.TempDir(), ""); err != nil {
		t.Fatal(err)
	}
	widgets, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'widgets'", nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := widgets.GetString("status"); got != "disabled" {
		t.Fatalf("widgets status = %s, want disabled", got)
	}
}

func TestCommitRegistry_MirrorsManifest(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "gizmos", "installed", "0.3.1", "@tinycld/gizmos@0.3.1")

	// Desired set upgrades gizmos and drops nothing; core stays.
	m := RebuildManifest{
		BuildID: "build-x",
		Members: []MemberSpec{
			{Slug: "tinycld", Version: "1.0.0", Spec: "git+https://x/tinycld"},
			{Slug: "gizmos", Version: "0.4.0", Spec: "@tinycld/gizmos@0.4.0"},
		},
	}
	if err := commitRegistry(app, m, t.TempDir(), ""); err != nil {
		t.Fatal(err)
	}
	gizmos, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatal(err)
	}
	if gizmos.GetString("version") != "0.4.0" {
		t.Fatalf("gizmos version = %s, want 0.4.0", gizmos.GetString("version"))
	}
}

// A member absent from the build but NOT explicitly uninstalled (uninstalledSlug
// == "") — e.g. reverted past — is disabled, not deleted, so it can be restored.
func TestCommitRegistry_DisablesDroppedMember(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "gizmos", "installed", "0.3.1", "@tinycld/gizmos@0.3.1")

	m := RebuildManifest{
		BuildID: "build-y",
		Members: []MemberSpec{{Slug: "tinycld", Version: "1.0.0", Spec: "git+https://x/tinycld"}},
	}
	if err := commitRegistry(app, m, t.TempDir(), ""); err != nil {
		t.Fatal(err)
	}
	gizmos, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil)
	if err != nil {
		t.Fatal(err)
	}
	if gizmos.GetString("status") != "disabled" {
		t.Fatalf("gizmos status = %s, want disabled", gizmos.GetString("status"))
	}
}

// A user-initiated uninstall (uninstalledSlug == the dropped slug) DELETES the
// registry row so the package leaves the admin list entirely — the fix for
// "delete only deactivates / can't re-enable".
func TestCommitRegistry_DeletesUninstalledMember(t *testing.T) {
	app := newMigrateTestApp(t)
	addPkgRegistryCollection(t, app)
	setRegistryRow(t, app, "core", "bundled", "1.0.0", "git+https://x/tinycld")
	setRegistryRow(t, app, "gizmos", "installed", "0.3.1", "@tinycld/gizmos@0.3.1")

	m := RebuildManifest{
		BuildID: "build-z",
		Members: []MemberSpec{{Slug: "tinycld", Version: "1.0.0", Spec: "git+https://x/tinycld"}},
	}
	// uninstalledSlug = "gizmos" → its row should be removed, not disabled.
	if err := commitRegistry(app, m, t.TempDir(), "gizmos"); err != nil {
		t.Fatal(err)
	}
	if _, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'gizmos'", nil); err == nil {
		t.Fatal("gizmos row still exists; expected it to be deleted on uninstall")
	}
	// The base must be untouched.
	if _, err := app.FindFirstRecordByFilter("pkg_registry", "slug = 'core'", nil); err != nil {
		t.Fatalf("core row should remain: %v", err)
	}
}

func TestDesiredSet_Install(t *testing.T) {
	current := []MemberSpec{
		{Slug: "tinycld", Version: "1.0.0", Spec: "git+https://x/tinycld#v1.0.0"},
	}
	delta := setDelta{op: "install", slug: "gizmos", version: "0.3.1", spec: "@tinycld/gizmos@0.3.1"}
	m := desiredSet("build-1", current, delta)
	if _, ok := m.MemberBySlug("gizmos"); !ok {
		t.Fatal("gizmos not added")
	}
	if len(m.Members) != 2 {
		t.Fatalf("want 2 members, got %d", len(m.Members))
	}
}

func TestDesiredSet_Uninstall(t *testing.T) {
	current := []MemberSpec{{Slug: "tinycld"}, {Slug: "gizmos"}}
	m := desiredSet("build-2", current, setDelta{op: "uninstall", slug: "gizmos"})
	if _, ok := m.MemberBySlug("gizmos"); ok {
		t.Fatal("gizmos should be removed")
	}
	if _, ok := m.MemberBySlug("tinycld"); !ok {
		t.Fatal("tinycld must remain")
	}
}

func TestDesiredSet_Upgrade_OverridesSpec(t *testing.T) {
	current := []MemberSpec{
		{Slug: "tinycld"},
		{Slug: "gizmos", Version: "0.3.1", Spec: "@tinycld/gizmos@0.3.1"},
	}
	m := desiredSet("build-3", current, setDelta{op: "version", slug: "gizmos", version: "0.4.0", spec: "@tinycld/gizmos@0.4.0"})
	ms, _ := m.MemberBySlug("gizmos")
	if ms.Version != "0.4.0" || ms.Spec != "@tinycld/gizmos@0.4.0" {
		t.Fatalf("gizmos not upgraded: %+v", ms)
	}
}

// A combined upgrade (base + a feature in one Apply) must fetch BOTH fresh.
// Folding desiredSet per change used to re-mark the base as FromCurrent on the
// second iteration, so the build copied the OLD base and only the last change
// took effect — the new feature was then built against the base it had just
// been upgraded away from, failing the peer-version check.
func TestDesiredSetMulti_UpgradesBaseAndFeatureTogether(t *testing.T) {
	current := []MemberSpec{
		{Slug: "tinycld", Version: "0.6.1", Spec: "git+https://x/tinycld#v0.6.1"},
		{Slug: "gizmos", Version: "0.6.0", Spec: "@tinycld/gizmos@0.6.0"},
		{Slug: "sprockets", Version: "0.2.0", Spec: "@tinycld/sprockets@0.2.0"},
	}
	m := desiredSetMulti("build-multi", current, []setDelta{
		{op: "version", slug: "tinycld", version: "0.6.2", spec: "git+https://x/tinycld#v0.6.2"},
		{op: "version", slug: "gizmos", version: "0.6.1", spec: "@tinycld/gizmos@0.6.1"},
	})

	for _, want := range []struct {
		slug, version string
	}{{"tinycld", "0.6.2"}, {"gizmos", "0.6.1"}} {
		ms, ok := m.MemberBySlug(want.slug)
		if !ok {
			t.Fatalf("%s missing from desired set", want.slug)
		}
		if ms.Version != want.version {
			t.Errorf("%s version = %q, want %q", want.slug, ms.Version, want.version)
		}
		if ms.FromCurrent {
			t.Errorf("%s marked FromCurrent; a changed member must be fetched fresh", want.slug)
		}
	}

	// The member no delta touched is still carried forward from the live build.
	untouched, ok := m.MemberBySlug("sprockets")
	if !ok {
		t.Fatal("sprockets dropped from desired set")
	}
	if !untouched.FromCurrent {
		t.Error("sprockets should be copied from the current build, not re-fetched")
	}
	if len(m.Members) != 3 {
		t.Fatalf("want 3 members, got %d", len(m.Members))
	}
}

// An install folded alongside a version change must still be appended once.
func TestDesiredSetMulti_InstallAndUpgradeTogether(t *testing.T) {
	current := []MemberSpec{
		{Slug: "tinycld", Version: "0.6.1", Spec: "git+https://x/tinycld#v0.6.1"},
	}
	m := desiredSetMulti("build-mixed", current, []setDelta{
		{op: "version", slug: "tinycld", version: "0.6.2", spec: "git+https://x/tinycld#v0.6.2"},
		{op: "install", slug: "gizmos", version: "0.1.0", spec: "@tinycld/gizmos@0.1.0"},
	})
	if len(m.Members) != 2 {
		t.Fatalf("want 2 members, got %d: %+v", len(m.Members), m.Members)
	}
	base, _ := m.MemberBySlug("tinycld")
	if base.Version != "0.6.2" || base.FromCurrent {
		t.Errorf("base not upgraded+fetched: %+v", base)
	}
	added, ok := m.MemberBySlug("gizmos")
	if !ok || added.Version != "0.1.0" || added.FromCurrent {
		t.Errorf("gizmos not installed fresh: %+v (ok=%v)", added, ok)
	}
}

func TestRebuild_HappyPath_Sequence(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var seq []string
	deps := rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error {
			seq = append(seq, "assemble")
			return os.MkdirAll(filepath.Join(dir, "tinycld", "server", "pb_migrations"), 0o755)
		},
		verifyCompat: func(m RebuildManifest, dir string) error {
			seq = append(seq, "verify")
			return nil
		},
		prepareTools: func(dir string) error {
			seq = append(seq, "tools")
			return nil
		},
		pipeline: func(j *installjob.Job, dir string) (buildOutput, error) {
			seq = append(seq, "pipeline")
			return buildOutput{}, nil
		},
		tagLog: func(buildID string) error {
			seq = append(seq, "tag:"+buildID)
			return nil
		},
		backupDB:       func() error { seq = append(seq, "backup"); return nil },
		syncMig:        func(buildDir string) (SyncResult, error) { seq = append(seq, "sync"); return SyncResult{}, nil },
		activate:       func(id string) error { seq = append(seq, "activate"); return nil },
		recordBuild:    func(out buildOutput) error { seq = append(seq, "record"); return nil },
		commitRegistry: func() error { seq = append(seq, "commit"); return nil },
		prune:          func(keep int) error { seq = append(seq, "prune"); return nil },
		finalizeLog:    func(status, errMsg string) { seq = append(seq, "finalize") },
		restart:        func() { seq = append(seq, "restart") },
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-1", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatal(err)
	}
	// The tag precedes the backup, so the snapshot a rollback restores
	// already names the build it rolled back from.
	want := "assemble,verify,tools,pipeline,tag:build-1,backup,sync,activate,record,commit,prune,finalize,restart"
	if got := strings.Join(seq, ","); got != want {
		t.Fatalf("sequence = %s, want %s", got, want)
	}
}

// A peer-version verify failure must abort BEFORE the build pipeline and the DB
// backup, discarding the build dir — live state untouched, nothing to restore.
func TestRebuild_VerifyCompatFailure_DiscardsBuildBeforeBackup(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var piped, backed, restored, activated bool
	var finalized string
	deps := rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error {
			return os.MkdirAll(dir, 0o755)
		},
		verifyCompat: func(m RebuildManifest, dir string) error {
			return fmt.Errorf("gizmos requires @tinycld/core >=0.5.0 (found: 0.0.4)")
		},
		pipeline: func(j *installjob.Job, dir string) (buildOutput, error) {
			piped = true
			return buildOutput{}, nil
		},
		backupDB:    func() error { backed = true; return nil },
		restoreDB:   func() error { restored = true; return nil },
		syncMig:     func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:    func(id string) error { activated = true; return nil },
		prune:       func(keep int) error { return nil },
		finalizeLog: func(status, errMsg string) { finalized = status },
		restart:     func() {},
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-vc", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err == nil {
		t.Fatal("expected the verify failure to fail the rebuild")
	}
	if piped || backed || activated {
		t.Fatalf("verify failure must precede pipeline/backup/activate (pipeline=%v backup=%v activate=%v)",
			piped, backed, activated)
	}
	if restored {
		t.Fatal("nothing to restore — failure precedes the backup")
	}
	if finalized != "failed" {
		t.Fatalf("finalizeLog status = %q, want failed", finalized)
	}
	if _, err := os.Stat(filepath.Join(state, "builds", "build-vc")); !os.IsNotExist(err) {
		t.Fatalf("build dir must be discarded after a verify failure (stat err = %v)", err)
	}
}

// A build-tools verify failure (the target pins a pnpm or Go this install
// cannot run) must abort BEFORE the build pipeline and the DB backup, discarding
// the build dir — live state untouched, nothing to restore.
func TestRebuild_PrepareToolsFailure_DiscardsBuildBeforeBackup(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var piped, backed, restored, activated bool
	var finalized, finalErr string
	deps := rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error {
			return os.MkdirAll(dir, 0o755)
		},
		verifyCompat: func(m RebuildManifest, dir string) error { return nil },
		prepareTools: func(dir string) error {
			return fmt.Errorf("this update needs build tools that this server does not have: pnpm 12.9.1")
		},
		pipeline: func(j *installjob.Job, dir string) (buildOutput, error) {
			piped = true
			return buildOutput{}, nil
		},
		backupDB:    func() error { backed = true; return nil },
		restoreDB:   func() error { restored = true; return nil },
		syncMig:     func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:    func(id string) error { activated = true; return nil },
		prune:       func(keep int) error { return nil },
		finalizeLog: func(status, errMsg string) { finalized, finalErr = status, errMsg },
		restart:     func() {},
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-vt", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err == nil {
		t.Fatal("expected the build-tools failure to fail the rebuild")
	}
	if piped || backed || activated || restored {
		t.Fatalf("build-tools failure must precede pipeline/backup/activate (pipeline=%v backup=%v activate=%v restore=%v)",
			piped, backed, activated, restored)
	}
	if finalized != "failed" || !strings.Contains(finalErr, "pnpm 12.9.1") {
		t.Fatalf("finalizeLog = (%q, %q), want failed with the tools message", finalized, finalErr)
	}
	if _, err := os.Stat(filepath.Join(state, "builds", "build-vt")); !os.IsNotExist(err) {
		t.Fatalf("build dir must be discarded after a build-tools failure (stat err = %v)", err)
	}
}

func TestRebuild_FinalizesLogOnFailure(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var finalized string
	deps := rebuildDeps{
		assemble:    func(m RebuildManifest, dir string) error { return fmt.Errorf("assemble broke") },
		pipeline:    func(j *installjob.Job, dir string) (buildOutput, error) { return buildOutput{}, nil },
		backupDB:    func() error { return nil },
		syncMig:     func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:    func(id string) error { return nil },
		prune:       func(keep int) error { return nil },
		finalizeLog: func(status, errMsg string) { finalized = status },
		restart:     func() {},
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	if err := rebuildWith(job, RebuildManifest{BuildID: "build-f"}, deps); err == nil {
		t.Fatal("expected error")
	}
	if finalized != "failed" {
		t.Fatalf("finalizeLog status = %q, want failed", finalized)
	}
}

func TestRebuild_PipelineFailure_NoActivateNoRestore(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var restored, activated bool
	deps := rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error { return nil },
		pipeline: func(j *installjob.Job, dir string) (buildOutput, error) {
			return buildOutput{}, fmt.Errorf("build broke")
		},
		backupDB:  func() error { return nil },
		restoreDB: func() error { restored = true; return nil },
		syncMig:   func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:  func(id string) error { activated = true; return nil },
		prune:     func(keep int) error { return nil },
		restart:   func() {},
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	if err := rebuildWith(job, RebuildManifest{BuildID: "build-2"}, deps); err == nil {
		t.Fatal("expected error")
	}
	if activated {
		t.Fatal("must NOT activate after pipeline failure")
	}
	// Failure precedes the backup, so restore should not run.
	if restored {
		t.Fatal("restore should not run when failure precedes backup")
	}
}

// writeFakeBackup drops a stand-in data.db.backup under the state's pb_data dir
// so the armed-backup helpers have a file to act on without running sqlite3.
func writeFakeBackup(t *testing.T, state string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(state, "pb_data"), 0o755); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(state, "pb_data", "data.db.backup")
	if err := os.WriteFile(p, []byte("fake-snapshot"), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

// armDatabaseBackup must LEAVE the backup file in place (it's the armed rollback
// snapshot) and write the marker recording the build it predates. This is the
// crux of review finding H3: the success-with-exit-75 path keeps the backup so
// the entrypoint can restore the DB if the new binary fails its health probe.
func TestArmDatabaseBackup_LeavesBackupAndWritesMarker(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	backup := writeFakeBackup(t, state)

	armDatabaseBackup("build-42")

	if _, err := os.Stat(backup); err != nil {
		t.Fatalf("armed backup must survive (not be deleted): %v", err)
	}
	got, err := os.ReadFile(dbArmedMarkerPath())
	if err != nil {
		t.Fatalf("arm marker not written: %v", err)
	}
	if string(got) != "build-42" {
		t.Fatalf("arm marker = %q, want build-42", got)
	}
}

// With no backup on disk there's nothing to arm; arming must not create a marker
// and must clear any stale one (e.g. left by a prior aborted op).
func TestArmDatabaseBackup_NoBackup_ClearsStaleMarker(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	if err := os.MkdirAll(filepath.Join(state, "pb_data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbArmedMarkerPath(), []byte("stale-build"), 0o644); err != nil {
		t.Fatal(err)
	}

	armDatabaseBackup("build-99") // no data.db.backup present

	if _, err := os.Stat(dbArmedMarkerPath()); !os.IsNotExist(err) {
		t.Fatal("stale arm marker should be cleared when there's no backup to arm")
	}
}

// The pre-activation restore closure (used ONLY for migrate/activate failures
// before the symlink swaps) must DISARM: remove both the backup file and the arm
// marker, since the live `current` never moved and there's no post-restart
// rollback to keep the backup for. Contrast with the success path, which arms.
func TestBackupRestoreClosure_DisarmsMarkerAndBackup(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)

	// backupDatabase shells out to sqlite3 (VACUUM INTO); require it here — it's
	// present in CI + the runtime image, and exercising the REAL restore closure
	// is the point of the test.
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("sqlite3 not on PATH; restore-closure disarm test needs it")
	}
	if err := os.MkdirAll(filepath.Join(state, "pb_data"), 0o755); err != nil {
		t.Fatal(err)
	}
	// A valid (empty) SQLite db for VACUUM INTO to snapshot. Let sqlite3 create
	// the file fresh (a non-DB placeholder would fail VACUUM with "file is not a
	// database").
	dbFile := filepath.Join(state, "pb_data", "data.db")
	if out, err := exec.Command("sqlite3", dbFile, "VACUUM;").CombinedOutput(); err != nil {
		t.Fatalf("init sqlite db: %v\n%s", err, out)
	}
	restoreFn, err := backupDatabase(context.Background(), filepath.Join(state, "builds", "x", "tinycld"))
	if err != nil {
		t.Fatalf("backupDatabase: %v", err)
	}
	// backupDatabase re-creates the backup; re-arm the marker to mimic an armed
	// state, then prove the restore closure disarms it.
	if err := os.WriteFile(dbArmedMarkerPath(), []byte("build-7"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Stale WAL/SHM from the forward-migrated DB: the restore must delete these or
	// SQLite would replay them over the snapshot and undo the restore.
	dbWAL := dbFile + "-wal"
	dbSHM := dbFile + "-shm"
	for _, f := range []string{dbWAL, dbSHM} {
		if err := os.WriteFile(f, []byte("stale"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := restoreFn(); err != nil {
		t.Fatalf("restore closure: %v", err)
	}
	if _, err := os.Stat(dbBackupPath()); !os.IsNotExist(err) {
		t.Fatal("restore closure must remove the backup file (disarm)")
	}
	if _, err := os.Stat(dbArmedMarkerPath()); !os.IsNotExist(err) {
		t.Fatal("restore closure must remove the arm marker (disarm)")
	}
	if _, err := os.Stat(dbWAL); !os.IsNotExist(err) {
		t.Fatal("restore closure must remove the stale -wal (else SQLite replays it)")
	}
	if _, err := os.Stat(dbSHM); !os.IsNotExist(err) {
		t.Fatal("restore closure must remove the stale -shm")
	}
}

// The happy-path rebuild must NOT invoke the restore closure (so the backup is
// left armed for the entrypoint), and its restart step must arm the marker.
func TestRebuild_HappyPath_ArmsBackup_NoRestore(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	backup := writeFakeBackup(t, state)
	var restored bool
	deps := rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error {
			return os.MkdirAll(filepath.Join(dir, "tinycld", "server", "pb_migrations"), 0o755)
		},
		pipeline:  func(j *installjob.Job, dir string) (buildOutput, error) { return buildOutput{}, nil },
		backupDB:  func() error { return nil }, // the fake backup already exists on disk
		restoreDB: func() error { restored = true; return nil },
		syncMig:   func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:  func(id string) error { return nil },
		// Mirror the production restart closure's arming so the test covers the
		// real success-path behavior (arm marker written, backup left in place).
		restart: func() { armDatabaseBackup("build-armed") },
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-armed", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatal(err)
	}
	if restored {
		t.Fatal("happy path must NOT restore the DB — the backup stays armed for the entrypoint")
	}
	if _, err := os.Stat(backup); err != nil {
		t.Fatalf("backup must survive the success path (armed): %v", err)
	}
	got, err := os.ReadFile(dbArmedMarkerPath())
	if err != nil || string(got) != "build-armed" {
		t.Fatalf("arm marker = %q (err %v), want build-armed", got, err)
	}
}

func TestRebuild_MigrateFailure_RestoresAndNoActivate(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	var restored, activated bool
	deps := rebuildDeps{
		assemble:  func(m RebuildManifest, dir string) error { return nil },
		pipeline:  func(j *installjob.Job, dir string) (buildOutput, error) { return buildOutput{}, nil },
		backupDB:  func() error { return nil },
		restoreDB: func() error { restored = true; return nil },
		syncMig:   func(buildDir string) (SyncResult, error) { return SyncResult{}, fmt.Errorf("down broke") },
		activate:  func(id string) error { activated = true; return nil },
		prune:     func(keep int) error { return nil },
		restart:   func() {},
	}
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	if err := rebuildWith(job, RebuildManifest{BuildID: "build-3"}, deps); err == nil {
		t.Fatal("expected error")
	}
	if !restored {
		t.Fatal("DB should be restored after a migration failure")
	}
	if activated {
		t.Fatal("must NOT activate after migration failure")
	}
}

// happyDeps returns a rebuildDeps whose every step succeeds, recording into the
// provided trackers. Individual tests override one field to inject a failure and
// assert the post-activation invariant (an already-live build is never rolled
// back; activate failure DOES restore).
func happyDeps(restored, restarted *bool) rebuildDeps {
	return rebuildDeps{
		assemble: func(m RebuildManifest, dir string) error {
			return os.MkdirAll(filepath.Join(dir, "tinycld", "server", "pb_migrations"), 0o755)
		},
		pipeline:       func(j *installjob.Job, dir string) (buildOutput, error) { return buildOutput{}, nil },
		backupDB:       func() error { return nil },
		restoreDB:      func() error { *restored = true; return nil },
		syncMig:        func(buildDir string) (SyncResult, error) { return SyncResult{}, nil },
		activate:       func(id string) error { return nil },
		recoverDB:      func() error { return nil },
		recordBuild:    func(out buildOutput) error { return nil },
		commitRegistry: func() error { return nil },
		prune:          func(keep int) error { return nil },
		finalizeLog:    func(status, errMsg string) {},
		restart:        func() { *restarted = true },
	}
}

func TestRebuild_RecordBuildFailure_StillSucceeds(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.recordBuild = func(out buildOutput) error { return fmt.Errorf("record broke") }

	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-rb", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatalf("recordBuild failure must NOT fail an already-live build: %v", err)
	}
	if restored {
		t.Fatal("must NOT restore the DB after activation on a recordBuild failure")
	}
	if !restarted {
		t.Fatal("a live build must still restart")
	}
	if job.Status != "success" {
		t.Fatalf("job status = %q, want success", job.Status)
	}
}

func TestRebuild_CommitRegistryFailure_StillSucceeds(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.commitRegistry = func() error { return fmt.Errorf("commit broke") }

	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-cr", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatalf("commitRegistry failure must NOT fail an already-live build: %v", err)
	}
	if restored {
		t.Fatal("must NOT restore the DB on a commitRegistry failure (new schema is correct)")
	}
	if !restarted {
		t.Fatal("a live build must still restart")
	}
}

func TestRebuild_PruneFailure_StillSucceeds(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.prune = func(keep int) error { return fmt.Errorf("prune broke") }

	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-pr", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatalf("prune failure must NOT fail an already-live build: %v", err)
	}
	if restored {
		t.Fatal("must NOT restore the DB on a prune failure (build is already live)")
	}
	if !restarted {
		t.Fatal("a live build must still restart even if prune fails")
	}
}

func TestRebuild_ActivateFailure_RestoresAndDoesNotRestart(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.activate = func(id string) error { return fmt.Errorf("activate broke") }

	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-af", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}
	if err := rebuildWith(job, m, deps); err == nil {
		t.Fatal("expected an error when activate fails")
	}
	if !restored {
		t.Fatal("activate failure (after backup) must restore the DB")
	}
	if restarted {
		t.Fatal("must NOT restart when activation failed")
	}
}

// The build id on the install-log row is bookkeeping for a later rollback;
// failing to save it must not stop a rebuild that is otherwise sound.
func TestRebuild_TagLogFailure_StillSucceeds(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.tagLog = func(string) error { return errors.New("database is locked") }
	job := &installjob.Job{ID: "j", Done: make(chan struct{})}
	m := RebuildManifest{BuildID: "build-1", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}

	if err := rebuildWith(job, m, deps); err != nil {
		t.Fatalf("rebuild err = %v, want nil", err)
	}
	if !restarted {
		t.Fatal("a tag failure stopped the rebuild before its restart")
	}
}

// bootstrappedApp is a real PocketBase app, so apis.Serve and the production
// rebuild wiring can run on it.
func bootstrappedApp(t *testing.T) *pocketbase.PocketBase {
	t.Helper()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: t.TempDir()})
	if err := app.Bootstrap(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { app.ResetBootstrapState() })
	return app
}

// withStubbedSteps keeps the production install-log steps of real and
// replaces every build step with one that succeeds, so a test can check what
// the production wiring writes to the row without a toolchain.
func withStubbedSteps(real rebuildDeps) rebuildDeps {
	var restored, restarted bool
	deps := happyDeps(&restored, &restarted)
	deps.tagLog = real.tagLog
	deps.finalizeLog = real.finalizeLog
	return deps
}

// The production rebuild saves the build id on its own install-log row, and
// the finalize that follows keeps it: the finalize saves the same record.
func TestProductionRebuildTagsItsInstallLogRow(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", t.TempDir())
	app := bootstrappedApp(t)
	addInstallLogCollection(t, app)
	job := installjob.New("install", "todo", "")
	logRecord := createInstallLog(app, job, "install")
	if logRecord == nil {
		t.Fatal("createInstallLog saved no row")
	}
	m := RebuildManifest{BuildID: "build-42", Members: []MemberSpec{{Slug: "tinycld", Spec: "x"}}}

	if err := rebuildWith(job, m, withStubbedSteps(productionRebuildDeps(detachedRun(context.Background()), app, job, m, logRecord))); err != nil {
		t.Fatal(err)
	}

	row, err := app.FindRecordById("pkg_install_log", logRecord.Id)
	if err != nil {
		t.Fatal(err)
	}
	if got := row.GetString("build_id"); got != "build-42" {
		t.Fatalf("build_id = %q, want build-42", got)
	}
	if got := row.GetString("status"); got != "success" {
		t.Fatalf("status = %q, want success", got)
	}
}
