package reports

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

// viewIsB holds when the view param is "b": params and values only.
const viewIsB = `{"op":"eq","args":[{"param":"view"},{"value":"b"}]}`

// gramsWhen groups the reader's feedings by animal; the grams column shows
// only in view "b" (%s is the column's showWhen, then the rest of the spec).
// The filter and the spec's sort read grams in both views: the filter keeps
// the feedings over 200 grams (f1 500, f2 800, f3 300; not f4 100), and the
// sort puts the heaviest first.
const gramsWhen = `{"version":4,"source":"zoo.feedings",
	"params":[{"id":"view","type":"choice","label":"View","default":"a","options":[{"value":"a","label":"A"},{"value":"b","label":"B"}]}],
	"columns":[
	{"id":"animal","path":[{"link":"animal"}]},
	{"id":"note","path":[{"field":"note"}]},
	{"id":"grams","label":"Grams","path":[{"field":"grams"}],"aggregate":"sum","showWhen":%s},
	{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"}],
	"filter":{"op":"gt","args":[{"col":"grams"},{"value":200}]},
	"groups":[{"id":"g","col":"animal","open":true,"subtotals":true}],
	"sort":[{"col":"grams","dir":"desc"}]%s}`

var gramsInB = fmt.Sprintf(gramsWhen, viewIsB, "")

func view(v string) map[string]string { return map[string]string{"view": fmt.Sprintf("%q", v)} }

// requireNoCellOnAnyRow fails when any row, of any kind, has a cell of the
// column (columnIDs is pivotorder_test.go's).
func requireNoCellOnAnyRow(t *testing.T, res *Result, id string) {
	t.Helper()
	for _, r := range res.Rows {
		for key := range r.Cells {
			if key == id || strings.HasPrefix(key, id+"@") {
				t.Fatalf("the %s row %q carries the cell %q", r.Kind, r.Label, key)
			}
		}
	}
}

func TestAShowWhenColumnIsOutOfTheResultWhenItsAnswerIsFalse(t *testing.T) {
	z := newZoo(t)
	out := z.run(t, "ann", gramsInB, Options{}, view("a"))
	if got := columnIDs(out); !slices.Equal(got, []string{"animal", "note", "cost"}) {
		t.Fatalf("view a: columns = %v, want animal, note, cost", got)
	}
	requireNoCellOnAnyRow(t, out, "grams")
	// The filter and the sort still read grams: f4 is out, the heaviest first.
	requireDetails(t, out, "note", "f2", "f1", "f3")

	in := z.run(t, "ann", gramsInB, Options{}, view("b"))
	if got := columnIDs(in); !slices.Equal(got, []string{"animal", "note", "grams", "cost"}) {
		t.Fatalf("view b: columns = %v, want animal, note, grams, cost", got)
	}
	requireDetails(t, in, "note", "f2", "f1", "f3")
	requireDetails(t, in, "grams", int64(800), int64(500), int64(300))
	if leo := oneRow(t, in, KindGroup, "Leo"); leo.Cells["grams"] != int64(1300) {
		t.Fatalf("view b: Leo's grams = %#v, want 1300", leo.Cells["grams"])
	}
	if total := lastTotal(t, in); total.Cells["grams"] != int64(1600) {
		t.Fatalf("view b: the Total's grams = %#v, want 1600", total.Cells["grams"])
	}
}

// A viewer sort on a column the run leaves out is dropped for that run (the
// spec's own order shows); in a view that shows the column it sorts by it.
func TestAViewerSortOnAColumnTheViewLeavesOutIsDropped(t *testing.T) {
	z := newZoo(t)
	asc := Options{Sort: []ViewSort{{Col: "grams", Dir: "asc"}}}
	out, err := z.try(t, "ann", gramsInB, asc, view("a"))
	if err != nil {
		t.Fatalf("view a with a sort on grams: %v", err)
	}
	requireDetails(t, out, "note", "f2", "f1", "f3")
	requireNoCellOnAnyRow(t, out, "grams")

	in := z.run(t, "ann", gramsInB, asc, view("b"))
	requireDetails(t, in, "note", "f1", "f2", "f3")
	requireDetails(t, in, "grams", int64(500), int64(800), int64(300))
}

func TestShowWhenRefusals(t *testing.T) {
	z := newZoo(t)
	readsField := `{"op":"gt","args":[{"path":[{"field":"grams"}]},{"value":0}]}`
	first := strings.Replace(gramsInB, `{"id":"animal","path":[{"link":"animal"}]}`,
		`{"id":"animal","path":[{"link":"animal"}],"showWhen":`+viewIsB+`}`, 1)
	// costBySpeciesAndMonth is pivot_test.go's.
	pivotCell := strings.Replace(fmt.Sprintf(costBySpeciesAndMonth, ""), `"aggregate":"sum"}]`,
		`"aggregate":"sum","showWhen":{"op":"eq","args":[{"value":1},{"value":1}]}}]`, 1)
	cases := map[string]struct{ spec, at, want string }{
		"reads a field":         {fmt.Sprintf(gramsWhen, readsField, ""), "columns.2.showWhen", "params and values only"},
		"the first column":      {first, "columns.0.showWhen", "first column"},
		"a pivot's cell column": {pivotCell, "columns.1.showWhen", "a pivot's cell column shows as the pivot's columns, so it has no showWhen"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			spec, _, err := Load([]byte(c.spec))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			requireSpecError(t, Validate(z.app, spec), 400, c.at, c.want)
		})
	}
}

// A layout may place a showWhen column: it is a column of the result in the
// views that show it.
func TestALayoutMayPlaceAShowWhenColumn(t *testing.T) {
	z := newZoo(t)
	raw := fmt.Sprintf(gramsWhen, viewIsB, `,"display":{"layouts":[{"width":"mobile","tracks":2,"cells":[{"col":"animal","line":1},{"col":"note","line":2},{"col":"grams","line":2},{"col":"cost","line":3}]}]}`)
	spec, _, err := Load([]byte(raw))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if err := Validate(z.app, spec); err != nil {
		t.Fatalf("Validate: %v", err)
	}
	z.run(t, "ann", raw, Options{}, view("a"))
}

func TestTheCSVOfAViewLeavesOutTheShowWhenColumn(t *testing.T) {
	s := newSavedZoo(t)
	rep := s.saved(t, "grams", "ann", "Grams", gramsInB, false)
	out := csvRecords(t, buildExportAs(t, s, "ann", rep.Id, "csv", `{"view":"a"}`, `{"today":"2026-11-16"}`).Bytes)
	if slices.Contains(out[0], "Grams") {
		t.Fatalf("view a: the CSV headings %q have Grams", out[0])
	}
	in := csvRecords(t, buildExportAs(t, s, "ann", rep.Id, "csv", `{"view":"b"}`, `{"today":"2026-11-16"}`).Bytes)
	if !slices.Contains(in[0], "Grams") {
		t.Fatalf("view b: the CSV headings %q have no Grams", in[0])
	}
	if len(out[0]) != len(in[0])-1 {
		t.Fatalf("view a has %d headings, view b %d: want one fewer", len(out[0]), len(in[0]))
	}
}
