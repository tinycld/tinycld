package carddav

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/emersion/go-vcard"
)

// PutAddressObject saves through saveAuthorized: a create is judged by the
// collection's CreateRule and an update by its UpdateRule, after the vCard is
// applied. The owner filter in the path lookup and the stamped owner field are
// not enough on their own: when a source collection's rule adds a clause the Go
// does not mirror (a disabled check, a guest exclusion, a read-only role), only
// the rule engine refuses the write.
//
// These tests pin the property, so the rule engine is what decides rather than
// a Go path that happens to agree with it.

func setupPutAuthzApp(t *testing.T) (*tests.TestApp, *Backend, *core.Record) {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.BoolField{Name: "disabled"})
	users.Fields.Add(&core.TextField{Name: "username"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}

	user := core.NewRecord(users)
	user.Set("email", "alice@example.com")
	user.Set("username", "alice")
	user.Set("password", "Password123!")
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}

	contacts := core.NewBaseCollection("contacts")
	contacts.Fields.Add(&core.TextField{Name: "uid", Required: true})
	contacts.Fields.Add(&core.TextField{Name: "full_name"})
	contacts.Fields.Add(&core.RelationField{
		Name: "owner", Required: true, CollectionId: users.Id, MaxSelect: 1,
	})
	if err := app.Save(contacts); err != nil {
		t.Fatal(err)
	}

	// Mounted at the alias /contacts so the path-based tests below read as a
	// client set up before the move to /dav/contacts. mount_test.go covers
	// both mounts.
	src := Source{
		Slug:       "contacts",
		Prefix:     "/contacts",
		Collection: "contacts",
		UIDField:   "uid",
		OwnerField: "owner",
		VCard:      VCardMap{Version: "4.0", Name: NameMap{Given: "full_name"}},
	}
	backend := newBackend(app, src)
	return app, backend, user
}

// setContactRules installs the collection rules under test.
func setContactRules(t *testing.T, app *tests.TestApp, create, update string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	ptr := func(s string) *string {
		if s == "" {
			return nil
		}
		return &s
	}
	own := "owner = @request.auth.id"
	col.ListRule = &own
	col.ViewRule = &own
	col.CreateRule = ptr(create)
	col.UpdateRule = ptr(update)
	col.DeleteRule = &own
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
}

// authedCtx builds the context the backend reads credentials from.
func authedCtx(t *testing.T, username, password string) context.Context {
	t.Helper()
	r, err := http.NewRequest(http.MethodPut, "/contacts/u/ab/default/x.vcf", nil)
	if err != nil {
		t.Fatal(err)
	}
	r.SetBasicAuth(username, password)
	return context.WithValue(context.Background(), httpRequestKey, r)
}

func newCard(uid, name string) vcard.Card {
	card := vcard.Card{}
	card.SetValue(vcard.FieldUID, uid)
	card.SetValue(vcard.FieldFormattedName, name)
	return card
}

// A create the collection's CreateRule forbids must not be written.
func TestPutAddressObject_CreateDeniedByCreateRule(t *testing.T) {
	app, backend, _ := setupPutAuthzApp(t)
	// A rule nobody satisfies. A create path that consults it fails; one that
	// consults nothing sails through.
	setContactRules(t, app, `owner = "nobody"`, `owner = @request.auth.id`)

	ctx := authedCtx(t, "alice", "Password123!")
	_, err := backend.PutAddressObject(ctx, "/contacts/u/ab/default/urn:uuid:new.vcf",
		newCard("urn:uuid:new", "Blocked"), nil)
	if err == nil {
		t.Fatal("a create the CreateRule forbids was accepted")
	}

	found, _ := app.FindRecordsByFilter("contacts", "uid = {:u}", "", 0, 0,
		map[string]any{"u": "urn:uuid:new"})
	if len(found) != 0 {
		t.Fatal("a denied create left a record behind")
	}
}

// An update the collection's UpdateRule forbids must not be applied.
func TestPutAddressObject_UpdateDeniedByUpdateRule(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `@request.auth.id != ""`)

	// Seed a contact the user owns.
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("uid", "urn:uuid:existing")
	rec.Set("full_name", "Original")
	rec.Set("owner", user.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	// Now forbid updates and try to overwrite it.
	setContactRules(t, app, `@request.auth.id != ""`, `owner = "nobody"`)

	ctx := authedCtx(t, "alice", "Password123!")
	_, err = backend.PutAddressObject(ctx, "/contacts/u/ab/default/urn:uuid:existing.vcf",
		newCard("urn:uuid:existing", "Overwritten"), nil)
	if err == nil {
		t.Fatal("an update the UpdateRule forbids was accepted")
	}

	fresh, err := app.FindRecordById("contacts", rec.Id)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.GetString("full_name") != "Original" {
		t.Fatalf("the record was modified despite the rule: %q", fresh.GetString("full_name"))
	}
}

// A write a collection rule refuses is a 403 on the wire. A bare error is what
// go-webdav reports as a 500, which a client reads as a server fault and
// retries instead of telling the user the write is not allowed.
func TestHandlerFor_DeniedWriteIs403(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	setContactRules(t, app, `owner = "nobody"`, `owner = "nobody"`)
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
	rec.Set("uid", "urn:uuid:existing")
	rec.Set("full_name", "Original")
	rec.Set("owner", user.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	handler := HandlerFor(app, []Source{backend.src})
	send := func(method, path, body string) int {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "text/vcard")
		req.SetBasicAuth("alice", "Password123!")
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		return res.Code
	}
	card := func(uid string) string {
		return "BEGIN:VCARD\r\nVERSION:4.0\r\nUID:" + uid + "\r\nFN:Blocked\r\nN:;Blocked;;;\r\nEND:VCARD\r\n"
	}

	cases := []struct {
		name, method, path, body string
	}{
		{"create", http.MethodPut, "/contacts/u/ab/default/urn:uuid:new.vcf", card("urn:uuid:new")},
		{"update", http.MethodPut, "/contacts/u/ab/default/urn:uuid:existing.vcf", card("urn:uuid:existing")},
		{"delete", http.MethodDelete, "/contacts/u/ab/default/urn:uuid:existing.vcf", ""},
	}
	for _, c := range cases {
		if got := send(c.method, c.path, c.body); got != http.StatusForbidden {
			t.Errorf("%s denied by rule: status = %d, want 403", c.name, got)
		}
	}
}

// New UIDs are urn:uuid: values, but rows stored before that (the app's create
// form once set a bare UUID) keep their UID: a rewrite would move the object to
// a new URL under every synced client. Lookup is by the stored value, so such a
// row must still be served and updated by its own path, without a duplicate.
func TestPutAddressObject_BareUUIDRowStillResolves(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	col, err := app.FindCollectionByNameOrId("contacts")
	if err != nil {
		t.Fatal(err)
	}
	const bare = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"
	rec := core.NewRecord(col)
	rec.Set("uid", bare)
	rec.Set("full_name", "Original")
	rec.Set("owner", user.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}

	ctx := authedCtx(t, "alice", "Password123!")
	path := "/contacts/u/ab/default/" + bare + ".vcf"
	obj, err := backend.GetAddressObject(ctx, path, nil)
	if err != nil {
		t.Fatalf("a bare-UUID row is not served by its path: %v", err)
	}
	if obj.Path != path {
		t.Fatalf("object path = %q, want %q", obj.Path, path)
	}

	if _, err := backend.PutAddressObject(ctx, path, newCard(bare, "Updated"), nil); err != nil {
		t.Fatalf("PUT to a bare-UUID row failed: %v", err)
	}
	found, err := app.FindRecordsByFilter("contacts", "owner = {:o}", "", 0, 0,
		map[string]any{"o": user.Id})
	if err != nil || len(found) != 1 {
		t.Fatalf("want the one row updated in place (err=%v, n=%d)", err, len(found))
	}
	if found[0].GetString("full_name") != "Updated" || found[0].GetString("uid") != bare {
		t.Fatalf("row = %q / %q, want Updated / %s",
			found[0].GetString("full_name"), found[0].GetString("uid"), bare)
	}
}

// The positive control: with rules the caller satisfies, both branches still
// work. Without it, refusing everything would pass the two tests above — and
// CardDAV silently refusing every write is a worse outcome than the latent
// hole it replaces.
func TestPutAddressObject_AllowedWritesStillSucceed(t *testing.T) {
	app, backend, user := setupPutAuthzApp(t)
	own := `owner = @request.auth.id`
	setContactRules(t, app, `@request.auth.id != ""`, own)

	ctx := authedCtx(t, "alice", "Password123!")

	if _, err := backend.PutAddressObject(ctx, "/contacts/u/ab/default/urn:uuid:ok.vcf",
		newCard("urn:uuid:ok", "Created"), nil); err != nil {
		t.Fatalf("an allowed create was refused: %v", err)
	}

	found, err := app.FindRecordsByFilter("contacts", "uid = {:u}", "", 0, 0,
		map[string]any{"u": "urn:uuid:ok"})
	if err != nil || len(found) != 1 {
		t.Fatalf("create did not persist (err=%v, n=%d)", err, len(found))
	}
	if found[0].GetString("owner") != user.Id {
		t.Fatal("owner not stamped from the authenticated user")
	}

	if _, err := backend.PutAddressObject(ctx, "/contacts/u/ab/default/urn:uuid:ok.vcf",
		newCard("urn:uuid:ok", "Updated"), nil); err != nil {
		t.Fatalf("an allowed update was refused: %v", err)
	}
	fresh, err := app.FindRecordById("contacts", found[0].Id)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.GetString("full_name") != "Updated" {
		t.Fatalf("update did not persist: %q", fresh.GetString("full_name"))
	}
}
