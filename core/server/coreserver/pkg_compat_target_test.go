package coreserver

import (
	"context"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase"

	"tinycld.org/core/installjob"
	"tinycld.org/core/pkgbuild/pkgbuildtest"
)

// The behavior of the verify itself is covered in pkgbuild/compat_verify_test.go.
// What must stay HERE is the production wiring: rebuild()'s dependency set must
// bind verifyCompat to the real checker. Without this, the orchestrator tests
// could pass with verifyCompat left nil in production and the whole gate
// silently absent.
func TestProductionRebuildDeps_WireVerifyCompat(t *testing.T) {
	buildDir := t.TempDir()
	pkgbuildtest.WriteBuildBase(t, buildDir, "0.0.4")
	pkgbuildtest.WriteBuildMember(t, buildDir, "gizmos", "2.0.0",
		map[string]string{corePackageKey: ">=0.5.0 <0.6.0"})
	m := RebuildManifest{BuildID: "b", Members: []MemberSpec{
		{Slug: baseMemberSlug, FromCurrent: true},
		{Slug: "gizmos"},
	}}

	deps := productionRebuildDeps(detachedRun(context.Background()), pocketbase.New(), &installjob.Job{ID: "j"}, m, nil)
	if deps.verifyCompat == nil {
		t.Fatal("production deps must wire verifyCompat")
	}
	err := deps.verifyCompat(m, buildDir)
	if err == nil || !strings.Contains(err.Error(), "gizmos") {
		t.Fatalf("production verifyCompat must refuse the violating build, got: %v", err)
	}
}

// Same wiring guard for the build-tools check: rebuild() must run it, or a
// target that moves its pnpm or Go pin fails half-way through the build again.
func TestProductionRebuildDeps_WirePrepareTools(t *testing.T) {
	m := RebuildManifest{BuildID: "b", Members: []MemberSpec{{Slug: baseMemberSlug, FromCurrent: true}}}
	deps := productionRebuildDeps(detachedRun(context.Background()), pocketbase.New(), &installjob.Job{ID: "j"}, m, nil)
	if deps.prepareTools == nil {
		t.Fatal("production deps must wire prepareTools")
	}
}
