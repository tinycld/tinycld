package fts

import "testing"

func TestOwnerScopeClause(t *testing.T) {
	s := OwnerScope{Field: "owner"}
	if got := s.clause(); got != "c.owner IN ({:scopeUser})" {
		t.Errorf("clause() = %q", got)
	}
	if got := s.params("u1")["scopeUser"]; got != "u1" {
		t.Errorf("params()[scopeUser] = %v", got)
	}
}

func TestMemberScopeClause(t *testing.T) {
	// MemberField and RecordField are deliberately DISTINCT here (unlike the
	// real cards config, where both are "project") so a bug that swaps the two
	// fields in clause() changes the emitted SQL and this test catches it. Do
	// not "tidy" these back to matching values.
	s := MemberScope{
		Table:       "gadgets_project_members",
		MemberField: "proj_id",
		UserField:   "user",
		RecordField: "project",
	}
	want := "c.project IN (SELECT proj_id FROM gadgets_project_members WHERE user = {:scopeUser})"
	if got := s.clause(); got != want {
		t.Errorf("clause() = %q, want %q", got, want)
	}
	if got := s.params("u1")["scopeUser"]; got != "u1" {
		t.Errorf("params()[scopeUser] = %v", got)
	}
}

// A private row must not be a search hit for a member who may not read it: the
// hit alone says the row's text matched. Identifiers come from config; the
// marker value and roles are bound.
func TestMemberScopeClause_PrivateRows(t *testing.T) {
	s := MemberScope{
		Table:       "gadgets_members",
		MemberField: "box",
		UserField:   "user",
		RecordField: "parent",
		Private: &PrivateRows{
			Field:      "visibility",
			Value:      "secret",
			OwnerField: "author",
			RoleField:  "role",
			Roles:      []string{"owner", "writer"},
		},
	}
	want := "c.parent IN (SELECT box FROM gadgets_members WHERE user = {:scopeUser})" +
		" AND (c.visibility != {:scopePrivate} OR c.author = {:scopeUser}" +
		" OR c.parent IN (SELECT box FROM gadgets_members WHERE user = {:scopeUser}" +
		" AND role IN ({:scopeRole0}, {:scopeRole1})))"
	if got := s.clause(); got != want {
		t.Errorf("clause() =\n%q\nwant\n%q", got, want)
	}
	p := s.params("u1")
	if p["scopeUser"] != "u1" || p["scopePrivate"] != "secret" ||
		p["scopeRole0"] != "owner" || p["scopeRole1"] != "writer" {
		t.Errorf("params() = %v", p)
	}
}

// A user invited by address reaches the row without a membership, and sees it
// even when it is private: the invitation is the grant.
func TestMemberScopeClause_InvitedRows(t *testing.T) {
	s := MemberScope{
		Table:       "gadgets_members",
		MemberField: "box",
		UserField:   "user",
		RecordField: "parent",
		Private: &PrivateRows{
			Field: "visibility", Value: "secret",
		},
		Invited: &InvitedRows{
			Table:       "gadget_invites",
			RecordField: "gadget",
			EmailField:  "address",
		},
	}
	want := "((c.parent IN (SELECT box FROM gadgets_members WHERE user = {:scopeUser})" +
		" AND (c.visibility != {:scopePrivate}))" +
		" OR c.id IN (SELECT gadget FROM gadget_invites WHERE address != ''" +
		" AND address = (SELECT LOWER(TRIM(email)) FROM users WHERE id = {:scopeUser})))"
	if got := s.clause(); got != want {
		t.Errorf("clause() =\n%q\nwant\n%q", got, want)
	}
}

func TestExcludeClause(t *testing.T) {
	if got := excludeClause(Config{}); got != "" {
		t.Errorf("no ExcludeField should emit nothing, got %q", got)
	}
	if got := excludeClause(Config{ExcludeField: "archived"}); got != " AND c.archived != true" {
		t.Errorf("excludeClause = %q", got)
	}
}

func TestCoerce(t *testing.T) {
	cases := []struct {
		raw  string
		typ  string
		want any
	}{
		{"1", "bool", true},
		{"0", "bool", false},
		{"true", "bool", true},
		{"false", "bool", false},
		{"", "bool", false},
		{"42", "number", float64(42)},
		{"3.5", "number", 3.5},
		{"", "number", 0},
		{"nope", "number", 0},
		{"hi", "", "hi"},
		{"hi", "string", "hi"},
	}
	for _, tc := range cases {
		if got := coerce(tc.raw, tc.typ); got != tc.want {
			t.Errorf("coerce(%q, %q) = %v (%T), want %v (%T)", tc.raw, tc.typ, got, got, tc.want, tc.want)
		}
	}
}
