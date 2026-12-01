package coreserver

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"tinycld.org/core/rlstest"
)

// The admin console's collections are granted by ORG ROLE. The `super_admins`
// junction that used to carry that authority is gone, along with the three
// migrations that created it and OR-ed its clause into every console
// collection (1910000005/07/11).
//
// These apply the REAL pb_migrations rather than restating rules, so a later
// migration that reintroduces a super_admins clause — or drops the role
// grants — turns this red instead of leaving a stale copy passing.
// (fresh_provision_guard_test.go has its own applyCoreMigrations with a
// different contract: it RETURNS the error so the refusal path is assertable.)
func adminConsoleTestApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app := rlstest.NewMigratedApp(t, rlstest.MigrationsDir(t, "../pb_migrations"))
	return app
}

// The collection must be gone. If a migration recreates it, the guards in
// pkg_install.go no longer consult it and the grant would be silently inert —
// worse than absent, because the UI would suggest an authority that does
// nothing.
func TestSuperAdminsCollectionIsGone(t *testing.T) {
	app := adminConsoleTestApp(t)

	if _, err := app.FindCollectionByNameOrId("super_admins"); err == nil {
		t.Fatal("super_admins collection still exists after migrations — " +
			"role is the only privilege axis now")
	}
}

// No surviving rule may reference the dropped table. A `@collection.super_admins`
// clause against a non-existent collection is not a no-op — it makes the whole
// rule fail to evaluate, which would lock out the very admins it was meant to
// admit.
func TestNoRuleReferencesSuperAdmins(t *testing.T) {
	app := adminConsoleTestApp(t)

	collections, err := app.FindAllCollections()
	if err != nil {
		t.Fatal(err)
	}

	for _, c := range collections {
		rules := map[string]*string{
			"list":   c.ListRule,
			"view":   c.ViewRule,
			"create": c.CreateRule,
			"update": c.UpdateRule,
			"delete": c.DeleteRule,
		}
		if c.IsAuth() {
			rules["manage"] = c.ManageRule
		}
		for label, r := range rules {
			if r != nil && strings.Contains(*r, "super_admins") {
				t.Errorf("%s.%sRule still references super_admins: %s", c.Name, label, *r)
			}
		}
	}
}

// Package writes are OWNER-only while console reads are admin-wide. This is
// the split the whole change turns on, so it's asserted on the shipped rules
// rather than only on the Go guards.
func TestAdminConsoleRulesGrantByRole(t *testing.T) {
	app := adminConsoleTestApp(t)

	cases := []struct {
		collection string
		rule       func(*core.Collection) *string
		label      string
		wantOwner  bool // owner-only (admins excluded)
	}{
		{"pkg_registry", func(c *core.Collection) *string { return c.CreateRule }, "create", true},
		{"pkg_registry", func(c *core.Collection) *string { return c.UpdateRule }, "update", true},
		{"pkg_registry", func(c *core.Collection) *string { return c.DeleteRule }, "delete", true},
		{"pkg_build", func(c *core.Collection) *string { return c.DeleteRule }, "delete", true},
		{"pkg_build", func(c *core.Collection) *string { return c.ListRule }, "list", false},
		{"pkg_build", func(c *core.Collection) *string { return c.ViewRule }, "view", false},
		{"system_settings", func(c *core.Collection) *string { return c.ListRule }, "list", false},
		{"system_settings", func(c *core.Collection) *string { return c.UpdateRule }, "update", false},
	}

	for _, tc := range cases {
		c, err := app.FindCollectionByNameOrId(tc.collection)
		if err != nil {
			t.Errorf("collection %s missing: %v", tc.collection, err)
			continue
		}
		r := tc.rule(c)
		if r == nil {
			t.Errorf("%s.%sRule is nil (superuser-only) — the console can't reach it",
				tc.collection, tc.label)
			continue
		}
		mentionsAdmin := strings.Contains(*r, `role = "admin"`)
		if tc.wantOwner && mentionsAdmin {
			t.Errorf("%s.%sRule admits admins but must be owner-only: %s",
				tc.collection, tc.label, *r)
		}
		if !tc.wantOwner && !mentionsAdmin {
			t.Errorf("%s.%sRule must admit admins (console read surface): %s",
				tc.collection, tc.label, *r)
		}
		if !strings.Contains(*r, `role = "owner"`) {
			t.Errorf("%s.%sRule must admit the owner: %s", tc.collection, tc.label, *r)
		}
	}
}
