package maskedviews

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"tinycld.org/core/rlstest"
)

// A fictional package: zoo_diary keeps a keeper's diary, and its entry is
// masked to readers who do not own the row.

func newDiaryApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app := rlstest.NewAssembledApp(t)
	diary := core.NewBaseCollection("zoo_diary")
	diary.ListRule = ptr(`@request.auth.id != ""`)
	diary.ViewRule = diary.ListRule
	diary.Fields.Add(
		&core.TextField{Name: "entry"},
		&core.TextField{Name: "day"},
		&core.TextField{Name: "owner"},
	)
	if err := app.Save(diary); err != nil {
		t.Fatal(err)
	}
	return app
}

func maskEntry(t *testing.T, app core.App) {
	t.Helper()
	mask := core.FieldMask{Condition: `owner = @request.auth.id`, Value: ""}
	if err := core.SetFieldMask(app, "zoo_diary", "entry", mask); err != nil {
		t.Fatal(err)
	}
}

func saveView(app core.App, name, query string) error {
	view := core.NewViewCollection(name)
	view.ListRule = ptr(`@request.auth.id != ""`)
	view.ViewRule = view.ListRule
	view.ViewQuery = query
	return app.Save(view)
}

func ptr(s string) *string { return &s }

func TestAViewThatReadsAMaskedColumnIsRefused(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	maskEntry(t, app)

	refused := map[string]string{
		"zoo_v_plain":   `SELECT id, entry FROM zoo_diary`,
		"zoo_v_expr":    `SELECT d.id, lower(d.entry) AS e FROM zoo_diary d`,
		"zoo_v_quoted":  `SELECT id, "Entry" AS e FROM [zoo_diary]`,
		"zoo_v_star":    `WITH c(a, b, x, y) AS (SELECT * FROM zoo_diary) SELECT a AS id, b AS e FROM c`,
		"zoo_v_subread": `SELECT id, (SELECT x.entry FROM zoo_diary x WHERE x.id = u.id) AS e FROM users u`,
	}
	for name, query := range refused {
		err := saveView(app, name, query)
		if err == nil || !strings.Contains(err.Error(), "field mask") {
			t.Errorf("%s: save = %v, want a field mask refusal", name, err)
		}
	}

	allowed := map[string]string{
		"zoo_v_day":   `SELECT id, day FROM zoo_diary`,
		"zoo_v_count": `SELECT day AS id, count(*) AS n FROM zoo_diary GROUP BY day`,
		"zoo_v_users": `SELECT id, name AS entry FROM users`,
	}
	for name, query := range allowed {
		if err := saveView(app, name, query); err != nil {
			t.Errorf("%s: save = %v, want it saved", name, err)
		}
	}
}

// An upgrade can add a mask over a column an existing view reads. Serving
// must still start: only that view is refused, every other collection is
// served as before.
func TestAViewSavedBeforeTheMaskIsRefusedAndServingStarts(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	if err := saveView(app, "zoo_v_plain", `SELECT id, entry FROM zoo_diary`); err != nil {
		t.Fatal(err)
	}
	if err := saveView(app, "zoo_v_days", `SELECT id, day FROM zoo_diary`); err != nil {
		t.Fatal(err)
	}
	maskEntry(t, app)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	keeper := core.NewRecord(users)
	keeper.SetEmail("keeper@zoo.test")
	keeper.Set("username", "keeper")
	keeper.Set("name", "Keeper")
	keeper.Set("role", "member")
	keeper.SetPassword("Password123!")
	if err := app.Save(keeper); err != nil {
		t.Fatal(err)
	}
	token, err := keeper.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	auth := map[string]string{"Authorization": token}
	for _, sc := range []tests.ApiScenario{
		{Name: "the unsafe view is refused", URL: "/api/collections/zoo_v_plain/records", ExpectedStatus: http.StatusServiceUnavailable, ExpectedContent: []string{"field mask"}},
		{Name: "the safe view is served", URL: "/api/collections/zoo_v_days/records", ExpectedStatus: http.StatusOK, ExpectedContent: []string{`"items"`}},
		{Name: "the source collection is served", URL: "/api/collections/zoo_diary/records", ExpectedStatus: http.StatusOK, ExpectedContent: []string{`"items"`}},
	} {
		sc.Method = http.MethodGet
		sc.Headers = auth
		sc.TestAppFactory = func(testing.TB) *tests.TestApp { return app }
		sc.DisableTestAppCleanup = true
		sc.Test(t)
	}
}

// keeperToken signs in a member who may read the diary and its views.
func keeperToken(t *testing.T, app core.App) string {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	keeper := core.NewRecord(users)
	keeper.SetEmail("keeper2@zoo.test")
	keeper.Set("username", "keeper2")
	keeper.Set("name", "Keeper")
	keeper.Set("role", "member")
	keeper.SetPassword("Password123!")
	if err := app.Save(keeper); err != nil {
		t.Fatal(err)
	}
	token, err := keeper.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func get(t *testing.T, app *tests.TestApp, token, url string, status int, content, notContent []string) {
	t.Helper()
	(&tests.ApiScenario{
		Method:                http.MethodGet,
		URL:                   url,
		Headers:               map[string]string{"Authorization": token},
		ExpectedStatus:        status,
		ExpectedContent:       content,
		NotExpectedContent:    notContent,
		TestAppFactory:        func(testing.TB) *tests.TestApp { return app },
		DisableTestAppCleanup: true,
	}).Test(t)
}

// A refused view is fixed by saving it with a query that names only safe
// columns. The refusal follows the change; the server does not need a restart.
func TestARefusedViewIsServedOnceItIsFixed(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	if err := saveView(app, "zoo_v_plain", `SELECT id, entry FROM zoo_diary`); err != nil {
		t.Fatal(err)
	}
	maskEntry(t, app)
	token := keeperToken(t, app)
	get(t, app, token, "/api/collections/zoo_v_plain/records", http.StatusServiceUnavailable, []string{"field mask"}, nil)

	view, err := app.FindCollectionByNameOrId("zoo_v_plain")
	if err != nil {
		t.Fatal(err)
	}
	view.ViewQuery = `SELECT id, day FROM zoo_diary`
	if err := app.Save(view); err != nil {
		t.Fatal(err)
	}
	// Read the refusal straight after the save: an API scenario starts the
	// server again, which would hide a refusal only refreshed at serve.
	if refused(app, "zoo_v_plain") {
		t.Error("the fixed view is still refused after its save")
	}
	get(t, app, token, "/api/collections/zoo_v_plain/records", http.StatusOK, []string{`"items"`}, nil)
}

// countListReads counts how often the check reads the collection list until
// the test ends.
func countListReads(t *testing.T) *int {
	t.Helper()
	n := 0
	orig := listCollections
	listCollections = func(app core.App) ([]*core.Collection, error) {
		n++
		return orig(app)
	}
	t.Cleanup(func() { listCollections = orig })
	return &n
}

// A pass reads the collection list once, however many views there are: a
// read per view made every collection change cost views × collections.
func TestAPassReadsTheCollectionListOnce(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	for i, q := range []string{
		`SELECT id, day FROM zoo_diary`,
		`SELECT id, owner FROM zoo_diary`,
		`SELECT id, day AS d FROM zoo_diary`,
	} {
		if err := saveView(app, fmt.Sprintf("zoo_v_%d", i), q); err != nil {
			t.Fatal(err)
		}
	}
	maskEntry(t, app)
	// Saved without validation, which would refuse it: this stands for a view
	// an older release left on disk.
	view := core.NewViewCollection("zoo_v_plain")
	view.ViewQuery = `SELECT id, entry FROM zoo_diary`
	if err := app.SaveNoValidate(view); err != nil {
		t.Fatal(err)
	}

	reads := countListReads(t)
	if !refused(app, "zoo_v_plain") {
		t.Error("the view that reads the masked column is not refused")
	}
	if *reads != 1 {
		t.Errorf("one pass read the collection list %d times, want 1", *reads)
	}
}

// A burst of collection changes (boot migrations, a package install) costs
// one pass at the next read, not one pass per collection. A pass after every
// save made a fresh tenant take 40 s to boot instead of 6 s.
func TestABurstOfChangesCostsOnePass(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	maskEntry(t, app)
	refused(app, "zoo_diary")

	reads := countListReads(t)
	for i := range 20 {
		c := core.NewBaseCollection(fmt.Sprintf("zoo_burst_%d", i))
		c.Fields.Add(&core.TextField{Name: "note"})
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
	if *reads != 0 {
		t.Fatalf("20 collection saves ran %d passes, want none until the next read", *reads)
	}
	refused(app, "zoo_diary")
	refused(app, "zoo_diary")
	if *reads != 1 {
		t.Errorf("reads after the burst = %d passes, want 1", *reads)
	}
}

// A refused view that is deleted leaves no refusal behind for a collection
// that later takes its name.
func TestADeletedViewLeavesNoRefusal(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	if err := saveView(app, "zoo_v_plain", `SELECT id, entry FROM zoo_diary`); err != nil {
		t.Fatal(err)
	}
	maskEntry(t, app)
	token := keeperToken(t, app)
	get(t, app, token, "/api/collections/zoo_v_plain/records", http.StatusServiceUnavailable, []string{"field mask"}, nil)

	view, err := app.FindCollectionByNameOrId("zoo_v_plain")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(view); err != nil {
		t.Fatal(err)
	}
	if refused(app, "zoo_v_plain") {
		t.Error("the deleted view is still refused")
	}
}

// A record that expands a relation into a refused view must not carry the
// view's columns either: the expand is another way to read the view.
func TestAnExpandIntoARefusedViewServesNoneOfItsColumns(t *testing.T) {
	app := newDiaryApp(t)
	Register(app)
	diary, err := app.FindCollectionByNameOrId("zoo_diary")
	if err != nil {
		t.Fatal(err)
	}
	entry := core.NewRecord(diary)
	entry.Set("entry", "the-hidden-entry")
	entry.Set("day", "monday")
	if err := app.Save(entry); err != nil {
		t.Fatal(err)
	}
	if err := saveView(app, "zoo_v_plain", `SELECT id, entry FROM zoo_diary`); err != nil {
		t.Fatal(err)
	}
	// Only a view may relate to a view: this one names no masked column, so
	// it is served, and its relation leads into the refused view.
	if err := saveView(app, "zoo_v_link", `SELECT p.id, p.id AS diary FROM zoo_v_plain p`); err != nil {
		t.Fatal(err)
	}
	link, err := app.FindCollectionByNameOrId("zoo_v_link")
	if err != nil {
		t.Fatal(err)
	}
	if f, ok := link.Fields.GetByName("diary").(*core.RelationField); !ok || f.CollectionId == "" {
		t.Fatalf("zoo_v_link.diary is %T, want a relation into zoo_v_plain", link.Fields.GetByName("diary"))
	}
	maskEntry(t, app)
	token := keeperToken(t, app)

	get(t, app, token, "/api/collections/zoo_v_link/records?expand=diary", http.StatusOK,
		[]string{entry.Id}, []string{"the-hidden-entry"})
}
