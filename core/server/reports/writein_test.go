package reports

import (
	"strings"
	"testing"
)

// countSheet groups the reader's feedings by animal with a write-in column
// "Counted" last; %s is the rest of that column's JSON, then the rest of
// the spec.
const countSheet = `{"version":4,"source":"zoo.feedings","columns":[
	{"id":"animal","path":[{"link":"animal"}]},
	{"id":"note","path":[{"field":"note"}]},
	{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"},
	{"id":"counted","label":"Counted","writeIn":true%s}],
	"groups":[{"id":"g","col":"animal","open":true,"subtotals":true}%s],
	"sort":[{"col":"note"}]%s}`

// countSheetWith fills countSheet's three %s (resultColumn is
// percent_scale_test.go's).
func countSheetWith(column, groups, rest string) string {
	spec := strings.Replace(countSheet, "%s", column, 1)
	spec = strings.Replace(spec, "%s", groups, 1)
	return strings.Replace(spec, "%s", rest, 1)
}

func TestAWriteInColumnNeedsNoPathAndNoFormula(t *testing.T) {
	z := newZoo(t)
	spec, _, err := Load([]byte(countSheetWith("", "", "")))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if err := Validate(z.app, spec); err != nil {
		t.Fatalf("Validate: %v", err)
	}
}

func TestAWriteInColumnIsABlankNumberOnDetailRowsOnly(t *testing.T) {
	z := newZoo(t)
	res := z.run(t, "ann", countSheetWith("", "", ""), Options{}, nil)
	c := resultColumn(t, res, "counted")
	if !c.WriteIn || c.Type != Number || c.Sortable {
		t.Fatalf("counted = %+v, want writeIn, type number, not sortable", c)
	}
	details := 0
	for _, r := range res.Rows {
		v, has := r.Cells["counted"]
		if r.Kind == KindDetail {
			details++
			if v != nil {
				t.Fatalf("detail %v: counted = %#v, want null", r.Cells["note"], v)
			}
			continue
		}
		if has {
			t.Fatalf("the %s row %q has a counted cell %#v", r.Kind, r.Label, v)
		}
	}
	if details != 4 {
		t.Fatalf("%d detail rows, want ann's 4 feedings", details)
	}
	requireRows(t, res, "kind", "group", "detail", "detail", "subtotal", "group", "detail", "detail", "subtotal", "total")
}

// A viewer sort on a write-in column is dropped, as for a column that is out
// of the run: the spec's own order shows.
func TestAViewerSortOnAWriteInColumnIsDropped(t *testing.T) {
	z := newZoo(t)
	res, err := z.try(t, "ann", countSheetWith("", "", ""), Options{Sort: []ViewSort{{Col: "counted", Dir: "desc"}}}, nil)
	if err != nil {
		t.Fatalf("a sort on the write-in column: %v", err)
	}
	requireDetails(t, res, "note", "f1", "f2", "f3", "f4")
}

func TestWriteInRefusals(t *testing.T) {
	z := newZoo(t)
	first := `{"version":4,"source":"zoo.feedings","columns":[
		{"id":"counted","label":"Counted","writeIn":true},
		{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"}]}`
	cases := map[string]struct{ spec, at string }{
		"with a path":       {countSheetWith(`,"path":[{"field":"grams"}]`, "", ""), "columns.3.writeIn"},
		"with a formula":    {countSheetWith(`,"formula":{"value":1}`, "", ""), "columns.3.writeIn"},
		"with an aggregate": {countSheetWith(`,"aggregate":"sum"`, "", ""), "columns.3.writeIn"},
		"with a total":      {countSheetWith(`,"total":"rows"`, "", ""), "columns.3.writeIn"},
		"with a rollup":     {countSheetWith(`,"rollup":{"value":0}`, "", ""), "columns.3.writeIn"},
		"with a drill":      {countSheetWith(`,"drill":{"report":"zoo.drill_target","levels":{"g":{"animals":{"groupKey":"g"}}}}`, "", ""), "columns.3.writeIn"},
		"hidden":            {countSheetWith(`,"hidden":true`, "", ""), "columns.3.writeIn"},
		"the first column":  {first, "columns.0.writeIn"},
		"a sort key":        {strings.Replace(countSheetWith("", "", ""), `"sort":[{"col":"note"}]`, `"sort":[{"col":"counted"}]`, 1), "columns.3.writeIn"},
		"a group's column":  {countSheetWith("", `,{"id":"c","col":"counted"}`, ""), "columns.3.writeIn"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			spec, _, err := Load([]byte(c.spec))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			requireSpecError(t, Validate(z.app, spec), 400, c.at, "write-in")
		})
	}
}

// A write-in column is a cell of a detail row: a report or a row with no
// such cell refuses it, each at its own path with its own text.
func TestWriteInRefusalsOfARowWithNoCell(t *testing.T) {
	z := newZoo(t)
	pivot := `{"version":4,"source":"zoo.feedings","columns":[
		{"id":"species","path":[{"link":"animal"},{"field":"species"}]},
		{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"},
		{"id":"counted","label":"Counted","writeIn":true}],
		"groups":[{"id":"g","col":"species"}],
		"pivot":{"path":[{"field":"fed"}],"bucket":"month","cell":"cost"}}`
	opening := strings.Replace(countSheetWith("", "", ""), `"subtotals":true}`,
		`"subtotals":true,"opening":{"label":"Start","cells":{"counted":{"value":0}}}}`, 1)
	computedRow := `{"version":4,"source":"zoo.feedings","columns":[
		{"id":"species","path":[{"link":"animal"},{"field":"species"}]},
		{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"},
		{"id":"counted","label":"Counted","writeIn":true}],
		"groups":[{"id":"g","col":"species"}],
		"layout":[{"section":"cats","title":"Lions","key":"lion"},{"row":"r","label":"R","cells":{"counted":{"value":1}}}]}`
	cases := map[string]struct{ spec, at, want string }{
		"in a pivot report":      {pivot, "columns.2.writeIn", "a pivot report has no detail rows to write on, so it has no write-in column"},
		"blank on detail rows":   {countSheetWith(`,"detail":"blank"`, "", ""), "columns.3.writeIn", "a write-in column is written on detail rows, so it is not blank on them"},
		"a group's opening cell": {opening, "groups.0.opening.cells.counted", "a write-in column has a cell on detail rows only, so it has no opening cell"},
		"a computed row's cell":  {computedRow, "layout.1.cells.counted", "a write-in column has a cell on detail rows only, so a computed row fills no cell of it"},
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

// A column with neither a path, a formula nor writeIn keeps today's refusal.
func TestAColumnWithNothingKeepsItsRefusal(t *testing.T) {
	z := newZoo(t)
	spec, _, err := Load([]byte(`{"version":4,"source":"zoo.feedings","columns":[
		{"id":"note","path":[{"field":"note"}]},
		{"id":"empty","label":"Empty"}]}`))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	requireSpecError(t, Validate(z.app, spec), 400, "columns.1", "a column has a path or a formula")
}
