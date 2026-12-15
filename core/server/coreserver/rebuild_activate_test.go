package coreserver

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func mkBuild(t *testing.T, state, id string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(state, "builds", id, "tinycld"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestActivateBuild_FlipsSymlink(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	mkBuild(t, state, "build-1")
	mkBuild(t, state, "build-2")

	if err := activateBuild("build-1"); err != nil {
		t.Fatal(err)
	}
	if got := currentBuildID(); got != "build-1" {
		t.Fatalf("current = %s, want build-1", got)
	}

	// Re-activate to a different build; symlink moves + previous recorded.
	if err := activateBuild("build-2"); err != nil {
		t.Fatal(err)
	}
	if got := currentBuildID(); got != "build-2" {
		t.Fatalf("current = %s, want build-2", got)
	}
	prev, err := os.ReadFile(filepath.Join(state, ".previous-build"))
	if err != nil {
		t.Fatalf(".previous-build not written: %v", err)
	}
	if string(prev) != "build-1" {
		t.Fatalf(".previous-build = %q, want build-1", prev)
	}
}

// mkBuildAged makes a build dir whose modification time is `age` in the past.
func mkBuildAged(t *testing.T, state, id string, age time.Duration) {
	t.Helper()
	mkBuild(t, state, id)
	at := time.Now().Add(-age)
	if err := os.Chtimes(filepath.Join(state, "builds", id), at, at); err != nil {
		t.Fatal(err)
	}
}

func assertBuilds(t *testing.T, state string, kept, pruned []string) {
	t.Helper()
	for _, id := range kept {
		if _, err := os.Stat(filepath.Join(state, "builds", id)); err != nil {
			t.Errorf("pruned %s, want it kept", id)
		}
	}
	for _, id := range pruned {
		if _, err := os.Stat(filepath.Join(state, "builds", id)); !os.IsNotExist(err) {
			t.Errorf("kept %s, want it pruned", id)
		}
	}
}

func TestPruneBuilds_KeepsCurrentRollbackAndNewest(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	for i, id := range []string{"build-4", "build-3", "build-2", "build-1"} {
		mkBuildAged(t, state, id, time.Duration(i+1)*time.Hour)
	}
	// current = build-2, rollback target = build-1: both older than build-3/4.
	if err := activateBuild("build-1"); err != nil {
		t.Fatal(err)
	}
	if err := activateBuild("build-2"); err != nil {
		t.Fatal(err)
	}
	if err := pruneBuilds(1); err != nil {
		t.Fatal(err)
	}
	assertBuilds(t, state, []string{"build-1", "build-2", "build-4"}, []string{"build-3"})
}

// An image build is named build-baked-<release id> and an in-app build
// build-<millis>; by name every build-<millis> sorts before every
// build-baked-*, so age must come from the directory, not the name.
func TestPruneBuilds_OrdersByAgeAcrossNameShapes(t *testing.T) {
	state := t.TempDir()
	t.Setenv("TINYCLD_STATE_DIR", state)
	mkBuildAged(t, state, "build-baked-2026-10-21-033939-deadbee", 50*24*time.Hour)
	mkBuildAged(t, state, "build-baked-2026-11-24-223000-deadbee", 20*24*time.Hour)
	mkBuildAged(t, state, "build-1797041285407", 3*24*time.Hour)
	mkBuildAged(t, state, "build-baked-2026-12-14-203843-deadbee", 5*time.Hour)
	mkBuildAged(t, state, "build-baked-2026-12-15-013632-deadbee", time.Hour)
	if err := activateBuild("build-baked-2026-12-14-203843-deadbee"); err != nil {
		t.Fatal(err)
	}
	if err := activateBuild("build-baked-2026-12-15-013632-deadbee"); err != nil {
		t.Fatal(err)
	}
	if err := pruneBuilds(1); err != nil {
		t.Fatal(err)
	}
	assertBuilds(t, state,
		[]string{"build-baked-2026-12-15-013632-deadbee", "build-baked-2026-12-14-203843-deadbee", "build-1797041285407"},
		[]string{"build-baked-2026-10-21-033939-deadbee", "build-baked-2026-11-24-223000-deadbee"},
	)
}
