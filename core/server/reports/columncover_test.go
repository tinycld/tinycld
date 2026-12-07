package reports

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// keySpec lists the ledger lines of code c1 with the key of their account: a
// value that reads only the link's key (storedKey).
const keySpec = `{"version":4,"source":"zoo.ledger",
	"columns":[{"id":"note","path":[{"field":"note"}]},{"id":"acct","path":[{"link":"account"},{"field":"id"}]}],
	"filter":{"op":"eq","args":[{"path":[{"field":"code"}]},{"value":"c1"}]}}`

// coverZoo is bookZoo with erin, whose grants read books A and B, and with an
// index on book in each kept collection when indexed is true.
func coverZoo(t *testing.T, indexed bool) *zoo {
	t.Helper()
	z := bookZoo(t)
	z.user(t, "erin")
	for _, book := range []string{bookA, bookB} {
		z.rec(t, "erin"+book, "zoo_ledger_access", map[string]any{"user": z.id("erin"), "book": book, "can_read": true})
	}
	if indexed {
		for _, name := range []string{"zoo_ledger", "zoo_ledger_accounts"} {
			col, err := z.app.FindCollectionByNameOrId(name)
			if err != nil {
				t.Fatal(err)
			}
			col.AddIndex("idx_"+name+"_book", false, "book", "")
			z.save(t, col)
		}
	}
	return z
}

// keyRows are a result's detail rows as note -> account key, sorted by note.
func keyRows(res *Result) map[string]any {
	out := map[string]any{}
	for _, r := range res.Rows {
		if r.Kind == KindDetail {
			out[r.Cells["note"].(string)] = r.Cells["acct"]
		}
	}
	return out
}

// joinsAccounts reports whether a statement of the run reads the account key
// through a join to the accounts, not from the line's own account column.
// (The key's label, the account's name, is read from the accounts either way.)
func joinsAccounts(t *testing.T, seen []readStatement) bool {
	t.Helper()
	checked, joins := 0, false
	for _, st := range seen {
		if !strings.Contains(st.sql, "w AS (") {
			continue
		}
		checked++
		joins = joins || !strings.Contains(st.sql, "NULLIF([[t1.account]], '') AS c1")
	}
	if checked == 0 {
		t.Fatal("no statement read the lines")
	}
	return joins
}

// A column rule whose values hold every value of the target's column shows
// every row of it: a value that reads only a link's key reads the line's own
// column, with no join to the accounts, as for a rule that reads no row. A
// reader whose values miss a book of the accounts keeps the join, which
// leaves the key blank for an account the reader cannot see. Both read what
// the join would read.
func TestAColumnRuleThatShowsEveryRowReadsTheStoredKey(t *testing.T) {
	z := coverZoo(t, true)
	seen := observeReads(t)
	got := keyRows(z.run(t, "erin", keySpec, Options{}, nil))
	want := map[string]any{"a1": z.id("accA"), "b1": z.id("accB1"), "b3": z.id("accB2")}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("erin reads %v, want %v", got, want)
	}
	if joinsAccounts(t, *seen) {
		t.Errorf("erin sees every account, but the run joins the accounts:\n%v", *seen)
	}

	*seen = nil
	got = keyRows(z.run(t, "ann", keySpec, Options{}, nil))
	want = map[string]any{"b1": z.id("accB1"), "b3": z.id("accB2")}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ann reads %v, want %v", got, want)
	}
	if !joinsAccounts(t, *seen) {
		t.Errorf("ann cannot see account accA (book A), but the run reads the stored key")
	}
}

// With no index that leads with the rule's column, the check is not made
// (each step of the walk would read the table): the value keeps its join.
func TestAColumnRuleWithNoIndexOnItsColumnKeepsTheJoin(t *testing.T) {
	z := coverZoo(t, false)
	seen := observeReads(t)
	got := keyRows(z.run(t, "erin", keySpec, Options{}, nil))
	want := map[string]any{"a1": z.id("accA"), "b1": z.id("accB1"), "b3": z.id("accB2")}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("erin reads %v, want %v", got, want)
	}
	if !joinsAccounts(t, *seen) {
		t.Error("the accounts have no book index, but the run reads the stored key")
	}
}

// The cover probe passes exactly when every value of the column is listed:
// the empty book of line x1 is a value too. It reads the table through the
// book index only, one seek for each value it walks.
func TestTheCoverProbePassesOnlyWhenEveryValueIsListed(t *testing.T) {
	z := coverZoo(t, true)
	col, err := z.app.FindCollectionByNameOrId("zoo_ledger")
	if err != nil {
		t.Fatal(err)
	}
	form, err := ruleFormOf(z.app, col, z.as("erin"))
	if err != nil || form.field != "book" {
		t.Fatalf("zoo_ledger is not a column rule on book (field %q, err %v)", form.field, err)
	}
	if !hasLeadingIndex(col, "book") {
		t.Fatal("hasLeadingIndex misses idx_zoo_ledger_book")
	}
	for _, c := range []struct {
		values []any
		want   bool
	}{
		{[]any{bookA, bookB}, false},
		{[]any{bookA, bookB, ""}, true},
		{[]any{"", bookB, bookA, "book-unused"}, true},
		{[]any{bookA}, false},
		{[]any{bookB, ""}, false},
	} {
		probe, params := coverProbe(form, c.values, isNullable(z.app, col, form.field))
		var ok bool
		if err := z.app.DB().NewQuery(probe).Bind(params).Row(&ok); err != nil {
			t.Fatalf("%v: %v\n%s", c.values, err, probe)
		}
		if ok != c.want {
			t.Errorf("values %q: the probe gives %v, want %v", c.values, ok, c.want)
		}
		raw, args := rawStatement(t, probe, params)
		plan := planSteps(queryPlan(t, readPool(t, z), raw, args))
		if i := slices.IndexFunc(plan, func(step string) bool { return scanOf("zoo_ledger").MatchString(step) }); i >= 0 {
			t.Errorf("the probe reads every line (%s):\n%s", plan[i], strings.Join(plan, "\n"))
		}
	}
	if isNullable(z.app, col, "book") {
		t.Error("a text field is NOT NULL, but isNullable says it may hold NULL")
	}
}

// An index whose leading column is another, a partial index and one in
// another collation do not serve the walk.
func TestHasLeadingIndexNeedsAWholeBinaryIndexOnTheColumn(t *testing.T) {
	col := core.NewBaseCollection("zoo_probe")
	for _, c := range []struct {
		index string
		want  bool
	}{
		{"CREATE INDEX i ON zoo_probe (book)", true},
		{"CREATE INDEX i ON zoo_probe (book, code)", true},
		{"CREATE INDEX i ON zoo_probe (`book` COLLATE BINARY)", true},
		{"CREATE INDEX i ON zoo_probe (code, book)", false},
		{"CREATE INDEX i ON zoo_probe (book) WHERE book != ''", false},
		{"CREATE INDEX i ON zoo_probe (book COLLATE NOCASE)", false},
	} {
		col.Indexes = []string{c.index}
		if got := hasLeadingIndex(col, "book"); got != c.want {
			t.Errorf("%s: hasLeadingIndex = %v, want %v", c.index, got, c.want)
		}
	}
}
