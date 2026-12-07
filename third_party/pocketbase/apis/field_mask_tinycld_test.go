package apis_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

// Field masks (core/field_mask_tinycld.go): a client filter or sort reads a
// masked field as its masked value unless the mask's condition holds for the
// reader. fm_notes masks title, tags and labels to readers who do not own the
// note.

type fieldMaskFixture struct {
	app       *tests.TestApp
	mux       http.Handler
	owner     *core.Record // owns notes "aaa hidden" and "zzz hidden"
	reader    *core.Record // owns note "mmm mine"
	superuser *core.Record
	notes     *core.Collection
	boards    *core.Collection
	aaa       *core.Record
	zzz       *core.Record
	mine      *core.Record
}

func newFieldMaskFixture(t *testing.T, notesListRule string) *fieldMaskFixture {
	t.Helper()

	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)

	f := &fieldMaskFixture{app: app}

	if f.owner, err = app.FindAuthRecordByEmail("users", "test@example.com"); err != nil {
		t.Fatal(err)
	}
	if f.reader, err = app.FindAuthRecordByEmail("users", "test2@example.com"); err != nil {
		t.Fatal(err)
	}
	if f.superuser, err = app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "test@example.com"); err != nil {
		t.Fatal(err)
	}

	f.boards = core.NewBaseCollection("fm_boards")
	f.boards.ListRule = types.Pointer(`@request.auth.id != ""`)
	f.boards.ViewRule = types.Pointer(`@request.auth.id != ""`)
	f.boards.Fields.Add(&core.TextField{Name: "name"})
	if err := app.Save(f.boards); err != nil {
		t.Fatal(err)
	}

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}

	f.notes = core.NewBaseCollection("fm_notes")
	f.notes.ListRule = types.Pointer(notesListRule)
	f.notes.ViewRule = types.Pointer(notesListRule)
	f.notes.Fields.Add(
		&core.TextField{Name: "title"},
		&core.JSONField{Name: "tags"},
		&core.SelectField{Name: "labels", Values: []string{"a", "b"}, MaxSelect: 2},
		&core.RelationField{Name: "owner", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "board", CollectionId: f.boards.Id, MaxSelect: 1},
	)
	if err := app.Save(f.notes); err != nil {
		t.Fatal(err)
	}

	board := core.NewRecord(f.boards)
	board.Set("name", "board")
	if err := app.Save(board); err != nil {
		t.Fatal(err)
	}

	newNote := func(title string, owner *core.Record) *core.Record {
		note := core.NewRecord(f.notes)
		note.Set("title", title)
		note.Set("tags", []string{"tag-" + title})
		note.Set("labels", []string{"a"})
		note.Set("owner", owner.Id)
		note.Set("board", board.Id)
		if err := app.Save(note); err != nil {
			t.Fatal(err)
		}
		return note
	}
	f.aaa = newNote("aaa hidden", f.owner)
	f.zzz = newNote("zzz hidden", f.owner)
	f.mine = newNote("mmm mine", f.reader)

	condition := `@request.auth.id != "" && owner = @request.auth.id`
	for field, value := range map[string]any{"title": "Busy", "tags": []any{}, "labels": "[]"} {
		if err := core.SetFieldMask(app, "fm_notes", field, core.FieldMask{Condition: condition, Value: value}); err != nil {
			t.Fatal(err)
		}
	}

	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	if f.mux, err = router.BuildMux(); err != nil {
		t.Fatal(err)
	}

	return f
}

// list returns the ids of the listed records, in order, and the status code.
func (f *fieldMaskFixture) list(t *testing.T, auth *core.Record, collection string, query url.Values) ([]string, int) {
	t.Helper()

	req := httptest.NewRequest(http.MethodGet, "/api/collections/"+collection+"/records?"+query.Encode(), nil)
	if auth != nil {
		token, err := auth.NewAuthToken()
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", token)
	}
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Logf("%s %s: %d %s", collection, query.Encode(), rec.Code, rec.Body.String())
		return nil, rec.Code
	}

	var body struct {
		Items []struct {
			Id string `json:"id"`
		} `json:"items"`
		TotalItems int `json:"totalItems"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	ids := make([]string, 0, len(body.Items))
	for _, item := range body.Items {
		ids = append(ids, item.Id)
	}
	if body.TotalItems != len(ids) {
		t.Fatalf("totalItems %d does not match the %d items", body.TotalItems, len(ids))
	}
	return ids, rec.Code
}

func filterQuery(filter string) url.Values {
	return url.Values{"filter": {filter}}
}

func TestFieldMaskListFilter(t *testing.T) {
	t.Parallel()

	f := newFieldMaskFixture(t, `@request.auth.id != ""`)

	scenarios := []struct {
		name     string
		auth     *core.Record
		filter   string
		expected []string
	}{
		{"reader: text filter", f.reader, `title ~ "hidden"`, []string{}},
		{"reader: lower modifier", f.reader, `title:lower ~ "hidden"`, []string{}},
		{"reader: exact match", f.reader, `title = "aaa hidden"`, []string{}},
		{"reader: the masked value matches", f.reader, `title = "Busy"`, []string{f.aaa.Id, f.zzz.Id}},
		{"reader: own note reads the real value", f.reader, `title ~ "mine"`, []string{f.mine.Id}},
		{"reader: json field", f.reader, `tags ~ "hidden"`, []string{}},
		{"reader: json path", f.reader, `tags.0 = "tag-aaa hidden"`, []string{}},
		{"reader: json path of own note", f.reader, `tags.0 = "tag-mmm mine"`, []string{f.mine.Id}},
		{"owner: text filter", f.owner, `title ~ "hidden"`, []string{f.aaa.Id, f.zzz.Id}},
		{"owner: json field", f.owner, `tags ~ "aaa"`, []string{f.aaa.Id}},
		{"superuser: text filter", f.superuser, `title ~ "hidden"`, []string{f.aaa.Id, f.zzz.Id}},
	}

	for _, s := range scenarios {
		t.Run(s.name, func(t *testing.T) {
			ids, code := f.list(t, s.auth, "fm_notes", filterQuery(s.filter))
			if code != http.StatusOK {
				t.Fatalf("expected 200, got %d", code)
			}
			slices.Sort(ids)
			expected := slices.Clone(s.expected)
			slices.Sort(expected)
			if !slices.Equal(ids, expected) {
				t.Fatalf("expected %v, got %v", expected, ids)
			}
		})
	}
}

func TestFieldMaskListSort(t *testing.T) {
	t.Parallel()

	f := newFieldMaskFixture(t, `@request.auth.id != ""`)

	// Real titles sort aaa, mmm, zzz. The reader reads both hidden titles
	// as "Busy", which sorts before "mmm mine".
	ids, code := f.list(t, f.reader, "fm_notes", url.Values{"sort": {"-title"}})
	if code != http.StatusOK {
		t.Fatalf("expected 200, got %d", code)
	}
	if len(ids) != 3 || ids[0] != f.mine.Id {
		t.Fatalf("reader: expected %s first, got %v", f.mine.Id, ids)
	}

	// The owner reads its own titles and the reader's title as "Busy".
	scenarios := []struct {
		auth     *core.Record
		expected []string
	}{
		{f.owner, []string{f.mine.Id, f.aaa.Id, f.zzz.Id}},
		{f.superuser, []string{f.aaa.Id, f.mine.Id, f.zzz.Id}},
	}
	for _, s := range scenarios {
		ids, code := f.list(t, s.auth, "fm_notes", url.Values{"sort": {"title"}})
		if code != http.StatusOK {
			t.Fatalf("expected 200, got %d", code)
		}
		if !slices.Equal(ids, s.expected) {
			t.Fatalf("%s: expected %v, got %v", s.auth.Email(), s.expected, ids)
		}
	}
}

func TestFieldMaskJoinedFilters(t *testing.T) {
	t.Parallel()

	f := newFieldMaskFixture(t, `@request.auth.id != ""`)

	scenarios := []struct {
		name     string
		auth     *core.Record
		filter   string
		expected int
	}{
		{"reader: back-relation any", f.reader, `fm_notes_via_board.title ?~ "hidden"`, 0},
		{"reader: back-relation all", f.reader, `fm_notes_via_board.title = "aaa hidden"`, 0},
		// "every note on the board" is checked in a multi-match subquery,
		// which must read the masked value too
		{"reader: back-relation all, masked value", f.reader, `fm_notes_via_board.title != "Busy"`, 0},
		{"superuser: back-relation all, masked value", f.superuser, `fm_notes_via_board.title != "Busy"`, 1},
		{"reader: relation", f.reader, `fm_notes_via_board.board.fm_notes_via_board.title ?~ "hidden"`, 0},
		{"owner: back-relation any", f.owner, `fm_notes_via_board.title ?~ "hidden"`, 1},
		{"superuser: back-relation any", f.superuser, `fm_notes_via_board.title ?~ "hidden"`, 1},
		{"superuser: @collection", f.superuser, `@collection.fm_notes.title ?~ "hidden"`, 1},
	}

	for _, s := range scenarios {
		t.Run(s.name, func(t *testing.T) {
			ids, code := f.list(t, s.auth, "fm_boards", filterQuery(s.filter))
			if code != http.StatusOK {
				t.Fatalf("expected 200, got %d", code)
			}
			if len(ids) != s.expected {
				t.Fatalf("expected %d boards, got %v", s.expected, ids)
			}
		})
	}
}

func TestFieldMaskEachModifierRefused(t *testing.T) {
	t.Parallel()

	f := newFieldMaskFixture(t, `@request.auth.id != ""`)

	if _, code := f.list(t, f.reader, "fm_notes", filterQuery(`labels:each = "a"`)); code != http.StatusBadRequest {
		t.Fatalf("reader: expected 400, got %d", code)
	}

	ids, code := f.list(t, f.superuser, "fm_notes", filterQuery(`labels:each = "a"`))
	if code != http.StatusOK || len(ids) != 3 {
		t.Fatalf("superuser: expected 3 notes, got %v (%d)", ids, code)
	}
}

func TestFieldMaskRulesReadRealColumn(t *testing.T) {
	t.Parallel()

	// The list rule hides notes whose real title contains "hidden". Were the
	// rule masked, the reader would read "Busy" and see every note.
	f := newFieldMaskFixture(t, `@request.auth.id != "" && title !~ "hidden"`)

	ids, code := f.list(t, f.reader, "fm_notes", url.Values{})
	if code != http.StatusOK {
		t.Fatalf("expected 200, got %d", code)
	}
	if !slices.Equal(ids, []string{f.mine.Id}) {
		t.Fatalf("expected only %s, got %v", f.mine.Id, ids)
	}
}

func TestFieldMaskRealtimeFilter(t *testing.T) {
	t.Parallel()

	f := newFieldMaskFixture(t, `@request.auth.id != ""`)

	topic := leaveTopic("fm_notes/*", `title ~ "hidden"`)
	reader := newLeaveClient(f.app, f.reader, topic)
	owner := newLeaveClient(f.app, f.owner, topic)
	readerPlain := newLeaveClient(f.app, f.reader, "fm_notes/*")

	f.aaa.Set("tags", []string{"changed"})
	if err := f.app.Save(f.aaa); err != nil {
		t.Fatal(err)
	}

	expectActions(t, "reader/filtered", reader, map[string]int{})
	expectActions(t, "owner/filtered", owner, map[string]int{"update": 1})
	expectActions(t, "reader/plain", readerPlain, map[string]int{"update": 1})
}

func TestSetFieldMaskValidates(t *testing.T) {
	t.Parallel()

	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()

	if err := core.SetFieldMask(app, "fm_notes", "title", core.FieldMask{Condition: " ", Value: ""}); err == nil {
		t.Fatal("expected an error for an empty condition")
	}
	if err := core.SetFieldMask(app, "", "title", core.FieldMask{Condition: "id != ''"}); err == nil {
		t.Fatal("expected an error for an empty collection")
	}
	if len(core.FieldMasksOf(app, "fm_notes")) != 0 {
		t.Fatal("expected no mask to be registered")
	}

	// A slice is kept as the JSON text a JSON column stores.
	if err := core.SetFieldMask(app, "fm_notes", "tags", core.FieldMask{Condition: "id != ''", Value: []any{}}); err != nil {
		t.Fatal(err)
	}
	if v := core.FieldMasksOf(app, "fm_notes")["tags"].Value; v != "[]" {
		t.Fatalf(`expected the value "[]", got %#v`, v)
	}
}
