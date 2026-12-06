package carddav

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

// A contact in the trash is absent from the listing (ListFilter excludes it),
// so it must be absent by path too. Otherwise a GET serves it, and a PUT edits
// it while it stays in the trash — the client and the web UI then disagree on
// whether the contact exists.

const trashedPath = "/contacts/u/ab/default/urn:uuid:trashed.vcf"

// setupSoftDeleteApp extends the authz fixture with a soft-delete field, the
// way the contacts package registers its Source.
func setupSoftDeleteApp(t *testing.T) (*tests.TestApp, *Backend, *core.Record) {
	t.Helper()
	app, backend, user := setupPutAuthzApp(t)

	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	col.Fields.Add(&core.DateField{Name: "deleted_at"})
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}

	backend.sources[0].SoftDeleteField = "deleted_at"
	backend.sources[0].ListFilter = "owner = {:ownerId} && deleted_at = ''"
	return app, backend, user
}

func seedTrashContact(t *testing.T, app *tests.TestApp, owner *core.Record, uid, name string, trashed bool) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("uid", uid)
	rec.Set("full_name", name)
	rec.Set("owner", owner.Id)
	if trashed {
		rec.Set("deleted_at", types.NowDateTime())
	}
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
	return rec
}

func requireNotFound(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("a trashed contact was served by path")
	}
	// go-webdav's HTTPError type is internal; its message starts with the
	// status code the handler sends.
	if !strings.HasPrefix(err.Error(), fmt.Sprintf("%d ", http.StatusNotFound)) {
		t.Fatalf("want a 404, got %v", err)
	}
}

func TestGetAddressObject_TrashedIsNotFound(t *testing.T) {
	app, backend, user := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	seedTrashContact(t, app, user, "urn:uuid:trashed", "Trashed", true)

	_, err := backend.GetAddressObject(authedCtx(t, "alice", "Password123!"), trashedPath, nil)
	requireNotFound(t, err)
}

func TestGetAddressObject_MissingIsNotFound(t *testing.T) {
	app, backend, _ := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)

	_, err := backend.GetAddressObject(authedCtx(t, "alice", "Password123!"),
		"/contacts/u/ab/default/urn:uuid:absent.vcf", nil)
	requireNotFound(t, err)
}

func TestPutAddressObject_TrashedIsNotFound(t *testing.T) {
	app, backend, user := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	rec := seedTrashContact(t, app, user, "urn:uuid:trashed", "Trashed", true)

	_, err := backend.PutAddressObject(authedCtx(t, "alice", "Password123!"), trashedPath,
		newCard("urn:uuid:trashed", "Edited"), nil)
	requireNotFound(t, err)

	fresh, err := app.FindRecordById("contacts", rec.Id)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.GetString("full_name") != "Trashed" {
		t.Fatalf("a trashed contact was edited: %q", fresh.GetString("full_name"))
	}
	found, _ := app.FindRecordsByFilter("contacts", "uid = {:u}", "", 0, 0,
		map[string]any{"u": "urn:uuid:trashed"})
	if len(found) != 1 {
		t.Fatalf("a PUT on a trashed path created a second record (n=%d)", len(found))
	}
}

func TestDeleteAddressObject_TrashedIsNotFound(t *testing.T) {
	app, backend, user := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	rec := seedTrashContact(t, app, user, "urn:uuid:trashed", "Trashed", true)
	stamp := rec.GetString("deleted_at")

	err := backend.DeleteAddressObject(authedCtx(t, "alice", "Password123!"), trashedPath)
	requireNotFound(t, err)

	fresh, err := app.FindRecordById("contacts", rec.Id)
	if err != nil {
		t.Fatalf("the trashed record is gone: %v", err)
	}
	if fresh.GetString("deleted_at") != stamp {
		t.Fatal("a DELETE on a trashed contact re-stamped deleted_at")
	}
}

// A soft delete is an update of the row, so the UpdateRule decides it, the
// same as a PUT edit.
func TestDeleteAddressObject_SoftDeleteDeniedByUpdateRule(t *testing.T) {
	app, backend, user := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = "nobody"`)
	rec := seedTrashContact(t, app, user, "urn:uuid:live", "Live", false)

	err := backend.DeleteAddressObject(authedCtx(t, "alice", "Password123!"),
		"/contacts/u/ab/default/urn:uuid:live.vcf")
	if err == nil {
		t.Fatal("a soft delete the UpdateRule forbids was accepted")
	}

	fresh, err := app.FindRecordById("contacts", rec.Id)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.GetString("deleted_at") != "" {
		t.Fatal("the record was trashed despite the rule")
	}
}

func TestDeleteAddressObject_SoftDeleteAllowed(t *testing.T) {
	app, backend, user := setupSoftDeleteApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	rec := seedTrashContact(t, app, user, "urn:uuid:live", "Live", false)

	if err := backend.DeleteAddressObject(authedCtx(t, "alice", "Password123!"),
		"/contacts/u/ab/default/urn:uuid:live.vcf"); err != nil {
		t.Fatalf("an allowed soft delete was refused: %v", err)
	}

	fresh, err := app.FindRecordById("contacts", rec.Id)
	if err != nil {
		t.Fatalf("a soft delete removed the row: %v", err)
	}
	if fresh.GetString("deleted_at") == "" {
		t.Fatal("deleted_at was not stamped")
	}
}

// Without a soft-delete field, DELETE removes the row; the DeleteRule decides.
func TestDeleteAddressObject_HardDeleteDeniedByDeleteRule(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	nobody := `owner = "nobody"`
	col.DeleteRule = &nobody
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}

	rec := core.NewRecord(col)
	rec.Set("uid", "urn:uuid:hard")
	rec.Set("full_name", "Hard")
	rec.Set("owner", user.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	err = backend.DeleteAddressObject(authedCtx(t, "alice", "Password123!"),
		"/contacts/u/ab/default/urn:uuid:hard.vcf")
	if err == nil {
		t.Fatal("a hard delete the DeleteRule forbids was accepted")
	}
	if _, err := app.FindRecordById("contacts", rec.Id); err != nil {
		t.Fatal("the record was deleted despite the rule")
	}
}

func TestDeleteAddressObject_HardDeleteAllowed(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("uid", "urn:uuid:hard")
	rec.Set("full_name", "Hard")
	rec.Set("owner", user.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	if err := backend.DeleteAddressObject(authedCtx(t, "alice", "Password123!"),
		"/contacts/u/ab/default/urn:uuid:hard.vcf"); err != nil {
		t.Fatalf("an allowed hard delete was refused: %v", err)
	}
	if _, err := app.FindRecordById("contacts", rec.Id); err == nil {
		t.Fatal("the record was not deleted")
	}
}
