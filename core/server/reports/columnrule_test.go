package reports

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/ganigeorgiev/fexpr"
	"github.com/pocketbase/dbx"
)

// bookRule is the list rule of a package that keeps one grant row for each
// reader and book: the row's book must be a book the reader's grant can read.
// One term reads the row (me.book ?= book); the rest read the request and the
// grant collection.
const bookRule = `@request.auth.id != "" && @collection.zoo_ledger_access:me.user ?= @request.auth.id` +
	` && @collection.zoo_ledger_access:me.book ?= book && @collection.zoo_ledger_access:me.can_read ?= true`

// The book names hold text found nowhere else, so a test can tell whether a
// statement's text holds one.
const (
	bookA = "book-alpha-7f3"
	bookB = "book-beta-2c9"
)

// bookZoo adds a ledger kept by book to the zoo:
//
//	zoo_ledger_access    user, book, can_read: the grant rows
//	zoo_ledger_accounts  book, name
//	zoo_ledger           book, code (indexed), account, amount, note
//
// Both kept collections have bookRule. The grants are the cross-row trap:
// ann can read B but not A, and bob can read A, so a rule that takes ann's
// user row from one grant and the book from another shows her A. cara's grant
// is for the empty book, and dave has none.
//
//	A: account accA, lines a1 a2     B: accounts accB1 accB2, lines b1 b2 b3
//	empty book: line x1
func bookZoo(t *testing.T) *zoo {
	t.Helper()
	z := newZoo(t)
	z.user(t, "cara")
	z.user(t, "dave")
	access := core.NewBaseCollection("zoo_ledger_access")
	access.Fields.Add(
		&core.RelationField{Name: "user", CollectionId: z.recs["ann"].Collection().Id, MaxSelect: 1},
		&core.TextField{Name: "book"},
		&core.BoolField{Name: "can_read"},
	)
	z.save(t, access)
	for _, g := range []struct {
		key, user, book string
		read            bool
	}{
		{"annA", "ann", bookA, false}, {"annB", "ann", bookB, true}, {"bobA", "bob", bookA, true}, {"caraBlank", "cara", "", true},
	} {
		z.rec(t, g.key, "zoo_ledger_access", map[string]any{"user": z.id(g.user), "book": g.book, "can_read": g.read})
	}
	accounts := core.NewBaseCollection("zoo_ledger_accounts")
	accounts.ListRule, accounts.ViewRule = rule(bookRule), rule(bookRule)
	accounts.Fields.Add(&core.TextField{Name: "book"}, &core.TextField{Name: "name"})
	z.save(t, accounts)
	ledger := core.NewBaseCollection("zoo_ledger")
	ledger.ListRule, ledger.ViewRule = rule(bookRule), rule(bookRule)
	ledger.Fields.Add(
		&core.TextField{Name: "book"},
		&core.TextField{Name: "code"},
		&core.RelationField{Name: "account", CollectionId: accounts.Id, MaxSelect: 1},
		&core.NumberField{Name: "amount"},
		&core.TextField{Name: "note"},
	)
	ledger.AddIndex("idx_zoo_ledger_code", false, "code", "")
	z.save(t, ledger)
	for _, a := range []struct{ key, book string }{{"accA", bookA}, {"accB1", bookB}, {"accB2", bookB}} {
		z.rec(t, a.key, "zoo_ledger_accounts", map[string]any{"book": a.book, "name": a.key})
	}
	for _, l := range []struct {
		key, book, code, account string
		amount                   int
	}{
		{"a1", bookA, "c1", "accA", 1}, {"a2", bookA, "c2", "accA", 2},
		{"b1", bookB, "c1", "accB1", 10}, {"b2", bookB, "c2", "accB1", 20}, {"b3", bookB, "c1", "accB2", 30},
		{"x1", "", "c1", "accB1", 100},
	} {
		z.rec(t, l.key, "zoo_ledger", map[string]any{"book": l.book, "code": l.code, "account": z.id(l.account), "amount": l.amount, "note": l.key})
	}
	RegisterSource(Source{
		Key: "zoo.ledger_accounts", Collection: "zoo_ledger_accounts", Label: "Ledger accounts",
		Fields: []Field{{Key: "name", Label: "Name", Type: Text, Aggregates: MinMax}},
	})
	RegisterSource(Source{
		Key: "zoo.ledger", Collection: "zoo_ledger", Label: "Ledger",
		Fields: []Field{
			{Key: "code", Label: "Code", Type: Text, Aggregates: MinMax},
			{Key: "note", Label: "Note", Type: Text, Aggregates: MinMax},
			{Key: "amount", Label: "Amount", Type: Number, Aggregates: SumAll},
		},
		Links: []Link{{Key: "account", Label: "Account", Target: "zoo.ledger_accounts", Cardinality: ToOne, Field: "account"}},
	})
	if err := CheckSources(z.app); err != nil {
		t.Fatalf("CheckSources: %v", err)
	}
	return z
}

// ledgerSpec lists the ledger lines of code c1 with their account, grouped by
// code: the run sends a group statement and a detail statement, each with
// the rule CTEs of the lines and the accounts.
const ledgerSpec = `{"version":4,"source":"zoo.ledger",
	"columns":[{"id":"note","path":[{"field":"note"}]},{"id":"code","path":[{"field":"code"}]},
		{"id":"acct","path":[{"link":"account"},{"field":"name"}]},{"id":"amt","path":[{"field":"amount"}]}],
	"groups":[{"id":"g","col":"code"}],
	"filter":{"op":"eq","args":[{"path":[{"field":"code"}]},{"value":"c1"}]}}`

// observeValues collects every values query a run asks until the test ends.
func observeValues(t *testing.T) *[]ruleRead {
	t.Helper()
	var seen []ruleRead
	saved := ruleValues
	ruleValues = func(ctx context.Context, db dbx.Builder, query string, params dbx.Params) ([]any, error) {
		seen = append(seen, ruleRead{sql: query, params: params})
		return saved(ctx, db, query, params)
	}
	t.Cleanup(func() { ruleValues = saved })
	return &seen
}

// sortedNotes are the notes of a result's detail rows (detailNotes), sorted.
func sortedNotes(res *Result) []string {
	out := detailNotes(res)
	slices.Sort(out)
	return out
}

// The book rule is a column rule: its rule in full is the rows whose book is
// in the list of the grants' books, and a statement binds that list, asked
// once, in place of it. Every reader reads the rows the list API gives,
// through the statement and through the rule in full; ann never reads book A,
// which only bob's grant can read.
func TestAColumnRuleReadsTheListAPIsRows(t *testing.T) {
	z := bookZoo(t)
	mux := z.mux(t)
	for _, collection := range []string{"zoo_ledger", "zoo_ledger_accounts"} {
		col, err := z.app.FindCollectionByNameOrId(collection)
		if err != nil {
			t.Fatal(err)
		}
		form, err := ruleFormOf(z.app, col, z.as("ann"))
		if err != nil {
			t.Fatal(err)
		}
		if form.values.sql == "" || form.probe != "" {
			t.Fatalf("%s: the book rule is not a column rule:\n%s", collection, form.sql)
		}
		if want := fmt.Sprintf("SELECT `%s`.* FROM `%s` WHERE +COALESCE(`%s`.`book`, '') IN (SELECT COALESCE(", collection, collection, collection); !strings.HasPrefix(form.sql, want) {
			t.Errorf("%s: the rule in full is\n%s\nwant it to start %s", collection, form.sql, want)
		}
		if !strings.HasPrefix(form.values.sql, "SELECT DISTINCT COALESCE(") || !strings.HasSuffix(form.values.sql, fmt.Sprintf("LIMIT %d", maxRuleValues+1)) {
			t.Errorf("%s: the values query is\n%s", collection, form.values.sql)
		}
		for _, user := range []string{"ann", "bob", "cara", "dave"} {
			with, got := sentRule(t, z, collection, user)
			if api := z.listIDs(t, mux, collection, user, ""); !reflect.DeepEqual(got, api) {
				t.Errorf("%s as %s: the statement reads %v, the list API gives %v\n%s", collection, user, got, api, with)
			}
			if full := ruleIDs(t, z, collection, user); !reflect.DeepEqual(got, full) {
				t.Errorf("%s as %s: the statement reads %v, the rule in full gives %v", collection, user, got, full)
			}
			if strings.Contains(with, "__rule") || strings.Contains(with, "zoo_ledger_access") {
				t.Errorf("%s as %s: the statement holds the rule's list:\n%s", collection, user, with)
			}
		}
	}
	for user, want := range map[string][]string{
		"ann": z.ids("b1", "b2", "b3"), "bob": z.ids("a1", "a2"), "cara": z.ids("x1"), "dave": {},
	} {
		if _, got := sentRule(t, z, "zoo_ledger", user); !reflect.DeepEqual(got, want) {
			t.Errorf("%s reads lines %v, want %v", user, got, want)
		}
	}
	// Through a run: ann's lines of code c1 are b1 and b3.
	if got := sortedNotes(z.run(t, "ann", ledgerSpec, Options{ExpandAll: true}, nil)); !reflect.DeepEqual(got, []string{"b1", "b3"}) {
		t.Errorf("ann's run reads %v, want [b1 b3]", got)
	}
	if got := sortedNotes(z.run(t, "bob", ledgerSpec, Options{ExpandAll: true}, nil)); !reflect.DeepEqual(got, []string{"a1"}) {
		t.Errorf("bob's run reads %v, want [a1]", got)
	}
}

// scanOf matches a plan step that reads every row of a table or alias.
func scanOf(name string) *regexp.Regexp {
	return regexp.MustCompile(`^SCAN ` + regexp.QuoteMeta(name) + `(\s|$)`)
}

// A filtered run over a column rule reads the lines through the index of the
// filter column: the rule's bound list is a test on each row the index finds,
// and no step reads every line.
func TestAColumnRuleKeepsTheTablesIndexes(t *testing.T) {
	z := bookZoo(t)
	seen := observeReads(t)
	z.run(t, "ann", ledgerSpec, Options{ExpandAll: true}, nil)
	checked := 0
	for _, st := range *seen {
		if !strings.Contains(st.sql, "FROM `zoo_ledger`") {
			continue
		}
		checked++
		raw, args := rawStatement(t, st.sql, st.params)
		plan := planSteps(queryPlan(t, readPool(t, z), raw, args))
		t.Logf("plan:\n%s", strings.Join(plan, "\n"))
		searched := false
		for _, step := range plan {
			searched = searched || strings.Contains(step, "USING INDEX idx_zoo_ledger_code")
			for _, name := range ruleReaders(raw, "zoo_ledger") {
				if scanOf(name).MatchString(step) {
					t.Errorf("the plan reads every line (%s):\n%s\n%s", step, strings.Join(plan, "\n"), st.sql)
				}
			}
		}
		if !searched {
			t.Errorf("the plan does not read the lines through the code index:\n%s\n%s", strings.Join(plan, "\n"), st.sql)
		}
	}
	if checked < 2 {
		t.Fatalf("%d statements read the lines, want the group and the detail statements", checked)
	}
}

// boundRule is a column rule's CTE as a statement holds it: the table's rows
// whose column is in a list of bound values.
var boundRule = regexp.MustCompile("^SELECT `(\\w+)`\\.\\* FROM `(\\w+)` WHERE \\+COALESCE\\(`\\w+`\\.`book`, ''\\) IN \\((\\{:rv_\\w+\\}(, )?)+\\)$")

// A run asks a column rule's values one time, however many statements and
// collections hold the rule, and binds them: no value is in a statement's
// text. A reader with no grant gets an empty list and no row.
func TestAColumnRulesValuesAreAskedOnceAndBound(t *testing.T) {
	z := bookZoo(t)
	values := observeValues(t)
	seen := observeReads(t)
	if got := sortedNotes(z.run(t, "ann", ledgerSpec, Options{ExpandAll: true}, nil)); len(got) != 2 {
		t.Fatalf("ann reads %v", got)
	}
	if len(*values) != 1 {
		t.Fatalf("the run asked %d values queries, want 1:\n%+v", len(*values), *values)
	}
	if strings.Contains((*values)[0].sql, z.id("ann")) {
		t.Errorf("the values query holds the reader's id in its text:\n%s", (*values)[0].sql)
	}
	statements := 0
	for _, st := range *seen {
		if !strings.Contains(st.sql, "zoo_ledger") {
			continue
		}
		statements++
		if strings.Contains(st.sql, bookB) || strings.Contains(st.sql, bookA) || strings.Contains(st.sql, "__rule") {
			t.Errorf("a statement holds a value or the rule's list in its text:\n%s", st.sql)
		}
		bodies, _ := withList(t, st.sql)
		rules := 0
		for name, body := range bodies {
			if !ruleName.MatchString(name) {
				continue
			}
			rules++
			if !boundRule.MatchString(body) {
				t.Errorf("rule CTE %s is not a bound list:\n%s", name, body)
			}
		}
		if rules != 2 {
			t.Errorf("the statement holds %d rule CTEs, want the lines' and the accounts':\n%s", rules, st.sql)
		}
		bound := false
		for name, v := range st.params {
			bound = bound || strings.HasPrefix(name, "rv_zoo_ledger_") && v == bookB
		}
		if !bound {
			t.Errorf("the statement does not bind ann's book: %v", st.params)
		}
	}
	if statements < 2 {
		t.Fatalf("%d statements read the ledger, want the group and the detail statements", statements)
	}

	*values, *seen = nil, nil
	if got := sortedNotes(z.run(t, "dave", ledgerSpec, Options{ExpandAll: true}, nil)); len(got) != 0 {
		t.Fatalf("dave, who has no grant, reads %v", got)
	}
	if len(*values) != 1 {
		t.Fatalf("dave's run asked %d values queries, want 1", len(*values))
	}
	for _, st := range *seen {
		if strings.Contains(st.sql, "zoo_ledger") && !strings.Contains(st.sql, "FROM `zoo_ledger` WHERE 0)") {
			t.Errorf("dave's statement reads lines:\n%s", st.sql)
		}
	}
}

// A values query that fails fails the run: no statement is sent, and the run
// gives the query's error, never rows read as if the list were empty or whole.
func TestAFailedValuesQueryFailsTheRun(t *testing.T) {
	z := bookZoo(t)
	fault := errors.New("the values query failed")
	saved := ruleValues
	ruleValues = func(context.Context, dbx.Builder, string, dbx.Params) ([]any, error) { return nil, fault }
	t.Cleanup(func() { ruleValues = saved })
	seen := observeReads(t)
	res, err := z.try(t, "ann", ledgerSpec, Options{ExpandAll: true}, nil)
	if !errors.Is(err, fault) || res == nil || len(res.Rows) != 0 {
		t.Fatalf("Run = %+v, %v, want the values query's error and no result", res, err)
	}
	if len(*seen) != 0 {
		t.Fatalf("the run sent %d statements after the failed values query", len(*seen))
	}
}

// With more values than maxRuleValues, the statement holds the rule's list in
// full, and the rows are still the list API's.
func TestALongValuesListKeepsTheRuleInTheStatement(t *testing.T) {
	z := bookZoo(t)
	for i := range maxRuleValues {
		z.rec(t, fmt.Sprintf("bulk%d", i), "zoo_ledger_access", map[string]any{"user": z.id("ann"), "book": fmt.Sprintf("bulk-%03d", i), "can_read": true})
	}
	z.rec(t, "bulkLine", "zoo_ledger", map[string]any{"book": "bulk-007", "code": "c1", "account": z.id("accB1"), "note": "bulkLine"})
	values := observeValues(t)
	with, got := sentRule(t, z, "zoo_ledger", "ann")
	if len(*values) != 1 {
		t.Fatalf("%d values queries, want 1", len(*values))
	}
	if !strings.Contains(with, "IN (SELECT COALESCE(") {
		t.Errorf("the statement does not hold the rule's list:\n%.600s", with)
	}
	if want := z.ids("b1", "b2", "b3", "bulkLine"); !reflect.DeepEqual(got, want) {
		t.Errorf("ann reads %v, want %v", got, want)
	}
	if api := z.listIDs(t, z.mux(t), "zoo_ledger", "ann", ""); !reflect.DeepEqual(got, api) {
		t.Errorf("ann reads %v, the list API gives %v", got, api)
	}
	if got := sortedNotes(z.run(t, "ann", ledgerSpec, Options{ExpandAll: true}, nil)); !reflect.DeepEqual(got, []string{"b1", "b3", "bulkLine"}) {
		t.Errorf("ann's run reads %v", got)
	}
}

// The grant terms of the shape tests: the reader's grant rows, the book term
// on the same `me` row, and the grant's can_read flag.
const (
	grantUser = `@collection.zoo_ledger_access:me.user ?= @request.auth.id`
	grantBook = `@collection.zoo_ledger_access:me.book ?= book`
	grantRead = `@collection.zoo_ledger_access:me.can_read ?= true`
)

// quotedNote is a note whose text holds the quotes and the backslash a rule
// writes escaped; quotedRule is the rule text that names it.
const (
	quotedNote = `it's "q" \ x`
	quotedRule = `"it's \"q\" \\ x"`
)

// shapeZoo adds one collection for each of shapes, its list and view rule,
// with the ledger's lines (book, note, amount) and one more line in book B
// whose note is quotedNote.
func shapeZoo(t *testing.T, shapes map[string]string) *zoo {
	t.Helper()
	z := bookZoo(t)
	for name, r := range shapes {
		col := core.NewBaseCollection(name)
		col.ListRule, col.ViewRule = rule(r), rule(r)
		col.Fields.Add(&core.TextField{Name: "book"}, &core.TextField{Name: "note"}, &core.NumberField{Name: "amount"})
		z.save(t, col)
		for _, key := range []string{"a1", "a2", "b1", "b2", "b3", "x1"} {
			line := z.recs[key]
			z.rec(t, name+key, name, map[string]any{"book": line.GetString("book"), "note": key, "amount": line.GetInt("amount")})
		}
		z.rec(t, name+"q", name, map[string]any{"book": bookB, "note": quotedNote, "amount": 5})
	}
	return z
}

// nullableSource is the table under the views of
// TestAColumnRuleOnNullColumnsReadsTheRulesRows; nullableQuery reads it with
// an empty value as NULL, as a view column can hold.
const (
	nullableSource = "zoo_nullable_src"
	nullableQuery  = "SELECT id, CAST(NULLIF(book, '') AS TEXT) AS book, CAST(NULLIF(note, '') AS TEXT) AS note, " +
		"CAST(NULLIF(amount, 0) AS REAL) AS amount FROM " + nullableSource
)

// A view column can be NULL, and a rule's test of it is then neither true nor
// false. The column form reads the rows the rule in full and the list API
// read, for a filter term, an OR's row side, and the column itself NULL.
func TestAColumnRuleOnNullColumnsReadsTheRulesRows(t *testing.T) {
	shapes := map[string]string{
		"zoo_null_filter": grantUser + ` && ` + grantBook + ` && ` + grantRead + ` && note != "b2" && amount < 50`,
		"zoo_null_or":     grantUser + ` && ` + grantBook + ` && (amount > 15 || ` + grantRead + `) && note != "b3"`,
	}
	z := bookZoo(t)
	src := core.NewBaseCollection(nullableSource)
	src.Fields.Add(&core.TextField{Name: "book"}, &core.TextField{Name: "note"}, &core.NumberField{Name: "amount"})
	z.save(t, src)
	for _, key := range []string{"a1", "a2", "b1", "b2", "b3", "x1"} {
		line := z.recs[key]
		z.rec(t, key+"src", nullableSource, map[string]any{"book": line.GetString("book"), "note": key, "amount": line.GetInt("amount")})
	}
	// NULL note and amount in book A (whose grant to ann cannot read) and in
	// book B, and every column NULL.
	z.rec(t, "nasrc", nullableSource, map[string]any{"book": bookA})
	z.rec(t, "nsrc", nullableSource, map[string]any{"book": bookB})
	z.rec(t, "nnsrc", nullableSource, map[string]any{})
	for name, r := range shapes {
		view := core.NewViewCollection(name)
		view.ViewQuery = nullableQuery
		view.ListRule, view.ViewRule = rule(r), rule(r)
		z.save(t, view)
		form, err := ruleFormOf(z.app, view, z.as("ann"))
		if err != nil {
			t.Fatal(err)
		}
		if form.values.sql == "" {
			t.Errorf("%s: not the column form:\n%s", name, form.sql)
		}
	}
	checkShapes(t, z, shapes)
}

// checkShapes checks each of shapes for every reader: the statement reads
// the rows the list API gives and the rows the rule in full gives.
func checkShapes(t *testing.T, z *zoo, shapes map[string]string) {
	t.Helper()
	mux := z.mux(t)
	for name := range shapes {
		for _, user := range []string{"ann", "bob", "cara", "dave"} {
			with, got := sentRule(t, z, name, user)
			if api := z.listIDs(t, mux, name, user, ""); !reflect.DeepEqual(got, api) {
				t.Errorf("%s as %s: the statement reads %v, the list API gives %v\n%s", name, user, got, api, with)
			}
			if full := ruleIDs(t, z, name, user); !reflect.DeepEqual(got, full) {
				t.Errorf("%s as %s: the statement reads %v, the rule in full gives %v", name, user, got, full)
			}
		}
	}
}

// A rule whose other terms read only the row's own columns, or are an OR of
// such a test and a test of the membership term's joined row, keeps the
// column form: its lists are bound, and every reader reads the rows the list
// API gives. ann's grant of book A cannot read, so in zoo_wide_or she reads
// the lines of A that pass the row side of the OR, and every line of B.
func TestAColumnRuleWithRowTermsKeepsTheColumnForm(t *testing.T) {
	shapes := map[string]string{
		"zoo_wide_filter": grantUser + ` && ` + grantBook + ` && ` + grantRead + ` && note != "b2" && amount < 50`,
		"zoo_wide_or":     grantUser + ` && ` + grantBook + ` && ((note != "a2" && note != "b1") || ` + grantRead + `)`,
		"zoo_wide_both": grantUser + ` && note != "b3" && ` + grantBook +
			` && (note = "a1" || ` + grantRead + ` && @collection.zoo_ledger_access:me.book ?!= "")`,
		"zoo_wide_quoted": grantUser + ` && ` + grantBook + ` && ` + grantRead + ` && note != ` + quotedRule,
		"zoo_wide_admin":  grantUser + ` && ` + grantBook + ` && ((note != "a1" && note != ` + quotedRule + `) || ` + grantRead + `)`,
	}
	z := shapeZoo(t, shapes)
	for name := range shapes {
		col, err := z.app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		form, err := ruleFormOf(z.app, col, z.as("ann"))
		if err != nil {
			t.Fatal(err)
		}
		if form.values.sql == "" {
			t.Errorf("%s: not the column form:\n%s", name, form.sql)
		}
		if hasOr := form.grantValues.sql != ""; hasOr == (name == "zoo_wide_filter" || name == "zoo_wide_quoted") {
			t.Errorf("%s: grant list = %v:\n%s", name, hasOr, form.sql)
		}
		with, _ := sentRule(t, z, name, "ann")
		if strings.Contains(with, "__rule") || strings.Contains(with, "zoo_ledger_access") || strings.Contains(with, bookB) {
			t.Errorf("%s: the statement holds a list or a value in its text:\n%s", name, with)
		}
	}
	checkShapes(t, z, shapes)
	for name, want := range map[string][]string{
		"zoo_wide_filter": {"b1", "b3", "q"},
		"zoo_wide_or":     {"a1", "b1", "b2", "b3", "q"},
		"zoo_wide_both":   {"a1", "b1", "b2", "q"},
		"zoo_wide_quoted": {"b1", "b2", "b3"},
		"zoo_wide_admin":  {"a2", "b1", "b2", "b3", "q"},
	} {
		keys := make([]string, len(want))
		for i, k := range want {
			keys[i] = name + k
		}
		if _, got := sentRule(t, z, name, "ann"); !reflect.DeepEqual(got, z.ids(keys...)) {
			t.Errorf("ann reads %v of %s, want %v", got, name, want)
		}
	}
}

// Rules that are not of the column shape keep their general form, and every
// reader reads the list API's rows: an OR around the membership term, "="
// with no "?" (PocketBase holds it against every joined row), and the shapes
// the row terms of a column rule may not take: a part of an OR that reads
// both the row and the joined row, another alias or the request; two such
// ORs; a row term that compares the row with the joined row; a modifier; an
// OR whose grant side is "=" with no "?".
func TestARuleOutsideTheColumnShapeKeepsItsForm(t *testing.T) {
	shapes := map[string]string{
		"zoo_shape_or": grantUser + ` && (` + grantBook + ` || ` + grantRead + `)`,
		"zoo_shape_eq": grantUser + ` && @collection.zoo_ledger_access:me.book = book && ` + grantRead,
		"zoo_shape_mixed": grantUser + ` && ` + grantBook +
			` && (note = "a1" && ` + grantRead + ` || @collection.zoo_ledger_access:me.book = "nope")`,
		"zoo_shape_alias": grantUser + ` && ` + grantBook +
			` && (note != "a1" || @collection.zoo_ledger_access:other.can_read ?= true)`,
		"zoo_shape_request": grantUser + ` && ` + grantBook + ` && (note != "a1" || @request.auth.id = "")`,
		"zoo_shape_two_or": grantUser + ` && ` + grantBook +
			` && (note != "a1" || ` + grantRead + `) && (note != "b1" || ` + grantRead + `)`,
		"zoo_shape_cross": grantUser + ` && ` + grantBook + ` && note != @collection.zoo_ledger_access:me.book`,
		"zoo_shape_lower": grantUser + ` && ` + grantBook + ` && note:lower != "b1"`,
		// "=" with no "?" as the whole grant side of an OR: PocketBase holds it
		// against every joined row of the record, which a list of books cannot.
		"zoo_shape_every": grantUser + ` && ` + grantBook + ` && (note = "a1" || @collection.zoo_ledger_access:me.can_read = true)`,
		// Of the shape on another column: it shows the check tells the shape
		// apart, not the collection.
		"zoo_shape_note": grantUser + ` && @collection.zoo_ledger_access:me.book ?= note`,
	}
	z := shapeZoo(t, shapes)
	for name := range shapes {
		col, err := z.app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		form, err := ruleFormOf(z.app, col, z.as("ann"))
		if err != nil {
			t.Fatal(err)
		}
		if isColumn := form.values.sql != ""; isColumn != (name == "zoo_shape_note") {
			t.Errorf("%s: column form = %v:\n%s", name, isColumn, form.sql)
		}
	}
	checkShapes(t, z, shapes)
}

// ruleText writes a rule back as text that parses to the same terms, text
// values with quotes and backslashes included.
func TestRuleTextParsesBack(t *testing.T) {
	for _, r := range []string{
		`a = "x" && (b != 'y' || c ?= 3)`,
		`note != ` + quotedRule,
		`note = "tab\there" || note = 'single "double"'`,
		`geoDistance(lon, lat, 1.5, "2") < 10`,
	} {
		groups, err := fexpr.Parse(r)
		if err != nil {
			t.Fatal(err)
		}
		text, ok := ruleText(groups)
		if !ok {
			t.Fatalf("%s: not written back", r)
		}
		back, err := fexpr.Parse(text)
		if err != nil {
			t.Fatalf("%s: %s does not parse: %v", r, text, err)
		}
		again, _ := ruleText(back)
		if again != "("+text+")" && again != text {
			t.Errorf("%s: written back as %s, then as %s", r, text, again)
		}
		if !reflect.DeepEqual(leafTokens(groups), leafTokens(back)) {
			t.Errorf("%s: written back as %s, which parses to other tokens", r, text)
		}
	}
}

// leafTokens lists the tokens and operators of a parsed rule in order.
func leafTokens(item any) []any {
	switch v := item.(type) {
	case fexpr.Expr:
		return []any{v.Left, v.Op, v.Right}
	case fexpr.ExprGroup:
		return leafTokens(v.Item)
	case []fexpr.ExprGroup:
		var out []any
		for i, g := range v {
			if i > 0 {
				out = append(out, g.Join)
			}
			out = append(out, leafTokens(g.Item)...)
		}
		return out
	}
	return nil
}
