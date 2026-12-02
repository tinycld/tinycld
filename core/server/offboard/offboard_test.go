package offboard

import (
	"errors"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"tinycld.org/core/guestauth"
	"tinycld.org/core/usernames"
)

// setupTestApp builds an in-memory PocketBase test app with one reassignable
// collection (test_events) whose ownership FK points at the users collection
// directly — the single-org model (the former user_org junction is gone).
//
// test_events.created_by is a required, non-cascade relation to users, which is
// the shape that pins a user record: without OffboardUser's reassign/delete
// pass, offboarding a user who owns an event would leave a dangling reference.
func setupTestApp(t *testing.T) *tests.TestApp {
	t.Helper()
	ResetReassignableForTesting()

	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("users collection: %v", err)
	}
	// The fixture users collection lacks the fields the tombstone writes.
	if users.Fields.GetByName("disabled") == nil {
		users.Fields.Add(&core.BoolField{Name: "disabled"})
	}
	if users.Fields.GetByName("deleted") == nil {
		users.Fields.Add(&core.DateField{Name: "deleted"})
	}
	if err := app.Save(users); err != nil {
		t.Fatalf("save users: %v", err)
	}

	events := core.NewBaseCollection("test_events")
	events.Fields.Add(&core.TextField{Name: "title", Required: true})
	events.Fields.Add(&core.RelationField{
		Name: "created_by", Required: true, CollectionId: users.Id,
		CascadeDelete: false, MaxSelect: 1,
	})
	if err := app.Save(events); err != nil {
		t.Fatalf("save test_events: %v", err)
	}

	RegisterReassignable(ReassignableRef{Collection: "test_events", Field: "created_by"})

	return app
}

func makeUser(t *testing.T, app core.App, email string) *core.Record {
	t.Helper()
	users, _ := app.FindCollectionByNameOrId("users")
	username, err := guestauth.PickAvailableUsername(app, usernames.Derive(email))
	if err != nil {
		t.Fatal(err)
	}
	u := core.NewRecord(users)
	u.SetEmail(email)
	u.Set("username", username)
	u.Set("name", "T")
	u.SetVerified(true)
	u.SetPassword("Password123!")
	if err := app.Save(u); err != nil {
		t.Fatalf("save user %s: %v", email, err)
	}
	return u
}

func makeEvent(t *testing.T, app core.App, title, createdBy string) *core.Record {
	t.Helper()
	col, _ := app.FindCollectionByNameOrId("test_events")
	e := core.NewRecord(col)
	e.Set("title", title)
	e.Set("created_by", createdBy)
	if err := app.Save(e); err != nil {
		t.Fatalf("save event %s: %v", title, err)
	}
	return e
}

// TestOffboardUser_ReassignRewritesOwnedFKs — a user owns test_events.created_by
// (a required non-cascade FK). ModeReassign rewrites the FK to the successor,
// then anonymizes the offboarded user.
func TestOffboardUser_ReassignRewritesOwnedFKs(t *testing.T) {
	app := setupTestApp(t)

	alice := makeUser(t, app, "alice@test.local")
	bob := makeUser(t, app, "bob@test.local")
	event := makeEvent(t, app, "Standup", alice.Id)

	result, err := OffboardUser(app, alice.Id, Plan{
		Mode:            ModeReassign,
		SuccessorUserID: bob.Id,
	}, alice.Id)
	if err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}
	if result.RecordsReassigned != 1 {
		t.Errorf("expected 1 record reassigned, got %d", result.RecordsReassigned)
	}
	if !result.UserAnonymized {
		t.Error("expected user_anonymized=true")
	}

	updated, err := app.FindRecordById("test_events", event.Id)
	if err != nil {
		t.Fatalf("re-find event: %v", err)
	}
	if updated.GetString("created_by") != bob.Id {
		t.Errorf("created_by: got %s, want %s", updated.GetString("created_by"), bob.Id)
	}

	// Alice keeps her name, so her work stays credited to her; her email and
	// sign-in are scrubbed.
	scrubbed, err := app.FindRecordById("users", alice.Id)
	if err != nil {
		t.Fatalf("re-find alice: %v", err)
	}
	if scrubbed.GetString("name") != "T" || !IsOffboarded(scrubbed) {
		t.Errorf("name = %q offboarded=%v, want the name kept and offboarded", scrubbed.GetString("name"), IsOffboarded(scrubbed))
	}
	if scrubbed.Email() == "alice@test.local" {
		t.Error("expected email to be scrubbed")
	}
}

// TestOffboardUser_KeepLeavesContent is the no-plan account delete: authored
// records stay attributed to the anonymized account.
func TestOffboardUser_KeepLeavesContent(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")
	event := makeEvent(t, app, "Standup", alice.Id)

	result, err := OffboardUser(app, alice.Id, Plan{Mode: ModeKeep}, alice.Id)
	if err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}
	if result.RecordsReassigned != 0 || result.RecordsDeleted != 0 || !result.UserAnonymized {
		t.Errorf("result = %+v, want only user_anonymized", result)
	}
	kept, err := app.FindRecordById("test_events", event.Id)
	if err != nil {
		t.Fatalf("event gone: %v", err)
	}
	if kept.GetString("created_by") != alice.Id {
		t.Errorf("created_by = %q, want %q", kept.GetString("created_by"), alice.Id)
	}
	scrubbed, _ := app.FindRecordById("users", alice.Id)
	if scrubbed.GetString("name") != "T" || !IsOffboarded(scrubbed) {
		t.Errorf("name = %q offboarded=%v, want the name kept and offboarded", scrubbed.GetString("name"), IsOffboarded(scrubbed))
	}
}

// TestOffboardUser_DeleteMyData removes the user's owned records instead of
// reassigning them, then anonymizes.
func TestOffboardUser_DeleteMyData(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")
	event := makeEvent(t, app, "Standup", alice.Id)

	result, err := OffboardUser(app, alice.Id, Plan{Mode: ModeDeleteMyData}, alice.Id)
	if err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}
	if result.RecordsDeleted != 1 {
		t.Errorf("expected 1 record deleted, got %d", result.RecordsDeleted)
	}
	if !result.UserAnonymized {
		t.Error("expected user_anonymized=true")
	}
	if _, err := app.FindRecordById("test_events", event.Id); err == nil {
		t.Error("expected event to be deleted")
	}
}

// TestOffboardUser_ReassignRequiresSuccessor — ModeReassign with no successor
// is an invalid plan.
func TestOffboardUser_ReassignRequiresSuccessor(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")

	_, err := OffboardUser(app, alice.Id, Plan{Mode: ModeReassign}, alice.Id)
	if !errors.Is(err, ErrInvalidPlan) {
		t.Fatalf("expected ErrInvalidPlan, got %v", err)
	}

	// Alice must NOT have been anonymized on a rejected plan.
	still, _ := app.FindRecordById("users", alice.Id)
	if IsOffboarded(still) {
		t.Error("user should not be anonymized when the plan is rejected")
	}
}

// TestOffboardUser_ReassignRejectsMissingSuccessor — a successor id that isn't a
// real users record is rejected.
func TestOffboardUser_ReassignRejectsMissingSuccessor(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")

	_, err := OffboardUser(app, alice.Id, Plan{
		Mode:            ModeReassign,
		SuccessorUserID: "does-not-exist",
	}, alice.Id)
	if !errors.Is(err, ErrInvalidPlan) {
		t.Fatalf("expected ErrInvalidPlan, got %v", err)
	}
}

// TestOffboardUser_ReassignRejectsSelfSuccessor — the successor can't be the
// offboarded user (their records would be reassigned to a user about to be
// anonymized).
func TestOffboardUser_ReassignRejectsSelfSuccessor(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")

	_, err := OffboardUser(app, alice.Id, Plan{
		Mode:            ModeReassign,
		SuccessorUserID: alice.Id,
	}, alice.Id)
	if !errors.Is(err, ErrInvalidPlan) {
		t.Fatalf("expected ErrInvalidPlan, got %v", err)
	}
}

// TestOffboardUser_RejectsUnknownMode — a bogus mode is an invalid plan.
func TestOffboardUser_RejectsUnknownMode(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")

	_, err := OffboardUser(app, alice.Id, Plan{Mode: Mode("nonsense")}, alice.Id)
	if !errors.Is(err, ErrInvalidPlan) {
		t.Fatalf("expected ErrInvalidPlan, got %v", err)
	}
}

// TestOffboardUser_RejectsEmptyUser — an empty user id is an invalid plan.
func TestOffboardUser_RejectsEmptyUser(t *testing.T) {
	app := setupTestApp(t)

	_, err := OffboardUser(app, "", Plan{Mode: ModeDeleteMyData}, "")
	if !errors.Is(err, ErrInvalidPlan) {
		t.Fatalf("expected ErrInvalidPlan, got %v", err)
	}
}

// TestOffboardUser_EmptyRegistry — a user who owns nothing (empty registry)
// still anonymizes cleanly.
func TestOffboardUser_EmptyRegistry(t *testing.T) {
	ResetReassignableForTesting()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	alice := makeUser(t, app, "alice@test.local")
	result, err := OffboardUser(app, alice.Id, Plan{Mode: ModeDeleteMyData}, "")
	if err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}
	if result.RecordsDeleted != 0 {
		t.Errorf("expected 0 records deleted, got %d", result.RecordsDeleted)
	}
	if !result.UserAnonymized {
		t.Error("expected user_anonymized=true")
	}
}

// TestOffboardUser_WritesAuditRow — with an actor set and an audit_logs
// collection present, a single summary audit row is written.
func TestOffboardUser_WritesAuditRow(t *testing.T) {
	app := setupTestApp(t)

	// Seed a minimal audit_logs collection (the de-orged shape: no org field).
	auditLogs := core.NewBaseCollection("audit_logs")
	auditLogs.Fields.Add(&core.TextField{Name: "action"})
	auditLogs.Fields.Add(&core.TextField{Name: "resource_type"})
	auditLogs.Fields.Add(&core.TextField{Name: "resource_id"})
	auditLogs.Fields.Add(&core.TextField{Name: "actor"})
	auditLogs.Fields.Add(&core.JSONField{Name: "metadata"})
	if err := app.Save(auditLogs); err != nil {
		t.Fatalf("save audit_logs: %v", err)
	}

	alice := makeUser(t, app, "alice@test.local")
	bob := makeUser(t, app, "bob@test.local")
	makeEvent(t, app, "Standup", alice.Id)

	if _, err := OffboardUser(app, alice.Id, Plan{
		Mode:            ModeReassign,
		SuccessorUserID: bob.Id,
	}, bob.Id); err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}

	rows, err := app.FindRecordsByFilter("audit_logs",
		"resource_id = {:uid}", "", 0, 0, map[string]any{"uid": alice.Id})
	if err != nil {
		t.Fatalf("find audit rows: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("expected 1 audit row, got %d", len(rows))
	}
	if got := rows[0].GetString("action"); got != "account_offboard.reassign" {
		t.Errorf("action = %q, want account_offboard.reassign", got)
	}
	if got := rows[0].GetString("actor"); got != bob.Id {
		t.Errorf("actor = %q, want %q", got, bob.Id)
	}
}

// TestAnonymizeUser scrubs PII directly, without touching owned records.
func TestAnonymizeUser(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")

	if err := AnonymizeUser(app, alice.Id); err != nil {
		t.Fatalf("AnonymizeUser: %v", err)
	}
	scrubbed, _ := app.FindRecordById("users", alice.Id)
	if scrubbed.GetString("name") != "T" || !IsOffboarded(scrubbed) {
		t.Errorf("name = %q offboarded=%v, want the name kept and offboarded", scrubbed.GetString("name"), IsOffboarded(scrubbed))
	}
	if scrubbed.Verified() {
		t.Error("expected verified=false after anonymize")
	}
}

// TestOffboardUser_RemovesGroupMemberships proves OffboardUser's call to
// groups.RemoveUserMemberships actually runs: a leaver's group_members rows
// must be gone once offboarding completes. This registers no groups grant
// table and binds none of groups' hooks — offboard only needs
// group_members itself to be droppable, the same tolerance
// RemoveUserMemberships extends to a lean-shell install missing the
// collection entirely (see TestOffboardUser_EmptyRegistry's registry-less
// counterpart in spirit: this proves the collection-present path instead).
func TestOffboardUser_RemovesGroupMemberships(t *testing.T) {
	app := setupTestApp(t)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}

	groupsCol := core.NewBaseCollection("groups")
	groupsCol.Fields.Add(&core.TextField{Name: "name", Required: true})
	if err := app.Save(groupsCol); err != nil {
		t.Fatalf("save groups: %v", err)
	}

	membersCol := core.NewBaseCollection("group_members")
	membersCol.Fields.Add(&core.RelationField{Name: "group", Required: true, CollectionId: groupsCol.Id, CascadeDelete: true, MaxSelect: 1})
	membersCol.Fields.Add(&core.RelationField{Name: "user", Required: true, CollectionId: users.Id, CascadeDelete: true, MaxSelect: 1})
	membersCol.AddIndex("idx_gm_unique", true, "`group`, `user`", "")
	if err := app.Save(membersCol); err != nil {
		t.Fatalf("save group_members: %v", err)
	}

	alice := makeUser(t, app, "alice@test.local")

	group := core.NewRecord(groupsCol)
	group.Set("name", "keepers")
	if err := app.Save(group); err != nil {
		t.Fatalf("save group: %v", err)
	}

	membership := core.NewRecord(membersCol)
	membership.Set("group", group.Id)
	membership.Set("user", alice.Id)
	if err := app.Save(membership); err != nil {
		t.Fatalf("save membership: %v", err)
	}

	if _, err := OffboardUser(app, alice.Id, Plan{Mode: ModeDeleteMyData}, ""); err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}

	n, err := app.CountRecords("group_members")
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("want no group_members rows left for the offboarded user, got %d", n)
	}
}

// A deleted user keeps its row (work stays credited) but frees its username
// and its seat, and is marked deleted so lists can hide it.
func TestOffboardUser_TombstonesTheUser(t *testing.T) {
	app := setupTestApp(t)
	alice := makeUser(t, app, "alice@test.local")
	oldUsername := alice.GetString("username")

	if _, err := OffboardUser(app, alice.Id, Plan{Mode: ModeKeep}, ""); err != nil {
		t.Fatalf("OffboardUser: %v", err)
	}

	got, err := app.FindRecordById("users", alice.Id)
	if err != nil {
		t.Fatalf("re-find alice: %v", err)
	}
	if want := "deleted-" + alice.Id; got.GetString("username") != want {
		t.Errorf("username = %q, want %q", got.GetString("username"), want)
	}
	if !got.GetBool("disabled") {
		t.Error("disabled = false, want true")
	}
	if got.GetDateTime("deleted").IsZero() {
		t.Error("deleted is empty, want a time")
	}

	users, _ := app.FindCollectionByNameOrId("users")
	reuse := core.NewRecord(users)
	reuse.SetEmail("alice2@test.local")
	reuse.Set("username", oldUsername)
	reuse.SetPassword("Password123!")
	if err := app.Save(reuse); err != nil {
		t.Fatalf("the freed username %q must be reusable: %v", oldUsername, err)
	}
}
