package reports

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"golang.org/x/text/cases"
)

func TestNaturalKeyOrdersDigitRunsAsNumbers(t *testing.T) {
	a2, a3, a10 := NaturalKey("A-2"), NaturalKey("a-3"), NaturalKey("A-10")
	if !(a2 < a10) {
		t.Fatalf("NaturalKey(A-2) %q is not before NaturalKey(A-10) %q", a2, a10)
	}
	if !(a2 < a3 && a3 < a10) {
		t.Fatalf("NaturalKey(a-3) %q is not between A-2 %q and A-10 %q", a3, a2, a10)
	}
	if got, want := NaturalKey("A-02"), a2; got != want {
		t.Fatalf("NaturalKey(A-02) = %q, want NaturalKey(A-2) %q (leading zeros do not count)", got, want)
	}
	if got := NaturalKey(""); got != "" {
		t.Fatalf("NaturalKey(\"\") = %q, want \"\"", got)
	}
	if x, y := NaturalKey("Bin 007x"), NaturalKey("bin 7X"); x != y {
		t.Fatalf("NaturalKey(Bin 007x) = %q, NaturalKey(bin 7X) = %q: want a tie", x, y)
	}
	for _, text := range []string{"North shelf", "Straße", "ÉTAGÈRE"} {
		if got, want := NaturalKey(text), cases.Fold().String(text); got != want {
			t.Fatalf("NaturalKey(%q) = %q, want its tc_fold form %q", text, got, want)
		}
	}
	// 20 and 21 digits pass a uint64; they still compare as numbers.
	nineteen, twenty, twentyOne := "x"+strings.Repeat("9", 19), "x1"+strings.Repeat("0", 19), "x1"+strings.Repeat("0", 20)
	if !(NaturalKey(nineteen) < NaturalKey(twenty) && NaturalKey(twenty) < NaturalKey(twentyOne)) {
		t.Fatalf("19, 20 and 21 digits are not in number order: %q %q %q", NaturalKey(nineteen), NaturalKey(twenty), NaturalKey(twentyOne))
	}
	if !(NaturalKey("x18446744073709551615") < NaturalKey("x18446744073709551616")) {
		t.Fatal("2^64-1 is not before 2^64")
	}
}

// naturalSites lists the sites by the natural key of their name.
const naturalSites = `{"version":4,"source":"zoo.sites","columns":[
	{"id":"name","path":[{"field":"name"}]}],
	"sort":[{"formula":{"op":"natural","args":[{"path":[{"field":"name"}]}]}}]}`

func withNaturalSites(t *testing.T, z *zoo) {
	t.Helper()
	for key, name := range map[string]string{"s10": "A-10", "s2": "A-2", "s3": "a-3", "b1": "B-1"} {
		z.rec(t, key, "zoo_sites", map[string]any{"name": name, "region": "north"})
	}
}

var naturalOrder = []string{"A-2", "a-3", "A-10", "B-1", "North", "South"}

func TestASortByTheNaturalKeyOrdersTheRowsAndTheCSV(t *testing.T) {
	s := newSavedZoo(t)
	withNaturalSites(t, s.zoo)
	res := s.run(t, "ann", naturalSites, Options{}, nil)
	var names []string
	for _, r := range res.Rows {
		if r.Kind == KindDetail {
			names = append(names, r.Cells["name"].(string))
		}
	}
	if !slices.Equal(names, naturalOrder) {
		t.Fatalf("rows = %q, want %q", names, naturalOrder)
	}

	rep := s.saved(t, "sites", "ann", "Sites", naturalSites, false)
	var csvNames []string
	for _, r := range csvRecords(t, s.buildCSV(t, "ann", rep.Id, `{}`).Bytes)[1:] {
		if r[0] != "Total" {
			csvNames = append(csvNames, r[0])
		}
	}
	if !slices.Equal(csvNames, naturalOrder) {
		t.Fatalf("CSV rows = %q, want %q", csvNames, naturalOrder)
	}
}

func TestNaturalTakesOneValue(t *testing.T) {
	z := newZoo(t)
	for name, args := range map[string]string{
		"none": `[]`,
		"two":  `[{"path":[{"field":"name"}]},{"value":"x"}]`,
	} {
		t.Run(name, func(t *testing.T) {
			raw := strings.Replace(naturalSites, `[{"path":[{"field":"name"}]}]}}]`, args+`}}]`, 1)
			spec, _, err := Load([]byte(raw))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			requireSpecError(t, Validate(z.app, spec), 400, "sort.0.formula", "natural takes 1 values")
		})
	}
}

// naturalNameColumn lists the sites with a natural name column, sorted by
// region only, so the order of the names comes from a heading sort.
const naturalNameColumn = `{"version":4,"source":"zoo.sites","columns":[
	{"id":"name","path":[{"field":"name"}],"natural":true},
	{"id":"region","path":[{"field":"region"}]}],
	"sort":[{"col":"region"}]}`

// plainNameColumn is naturalNameColumn without the flag.
var plainNameColumn = strings.Replace(naturalNameColumn, `,"natural":true`, ``, 1)

func asAny(names []string) []any {
	out := make([]any, len(names))
	for i, n := range names {
		out[i] = n
	}
	return out
}

func reversed(names []string) []string {
	out := slices.Clone(names)
	slices.Reverse(out)
	return out
}

// columns[].natural: a text column only. optionsFrom.natural: a text label
// only.
func TestTheNaturalFlagsAreChecked(t *testing.T) {
	z := newZoo(t)
	accepted := map[string]string{
		"a text path": naturalNameColumn,
		"a text formula": `{"version":4,"source":"zoo.sites","columns":[
			{"id":"name","path":[{"field":"name"}]},
			{"id":"low","formula":{"op":"lower","args":[{"col":"name"}]},"natural":true}]}`,
		"a text option label": `{"version":4,"source":"zoo.feedings",
			"params":[{"id":"sites","type":"choice","multiple":true,
				"optionsFrom":{"source":"zoo.sites","value":[{"field":"id"}],"label":[{"field":"name"}],"natural":true}}],
			"columns":[{"id":"note","path":[{"field":"note"}]}]}`,
		// A select shows its option's label, which is text.
		"a select path": `{"version":4,"source":"zoo.sites","columns":[
			{"id":"name","path":[{"field":"name"}]},
			{"id":"region","path":[{"field":"region"}],"natural":true}]}`,
		// A child row first column that a detail label stands in for may be
		// sorted by a reader (viewSortPlans byLabel), so it may be natural.
		"a nested first column with a detail label": `{"version":4,"source":"zoo.sites","columns":[
			{"id":"animal","path":[{"link":"animals","mode":"nest"},{"field":"name"}],"natural":true},
			{"id":"site","path":[{"field":"name"}]}],
			"sort":[{"col":"site"}],"detail":{"label":{"path":[{"field":"name"}]}}}`,
	}
	for name, raw := range accepted {
		t.Run(name, func(t *testing.T) {
			spec, _, err := Load([]byte(raw))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			if err := Validate(z.app, spec); err != nil {
				t.Fatalf("Validate: %v", err)
			}
		})
	}
	refused := []struct{ name, raw, at, want string }{
		{"a number path", `{"version":4,"source":"zoo.animals","columns":[
			{"id":"name","path":[{"field":"name"}]},
			{"id":"weight","path":[{"field":"weight"}],"natural":true}]}`, "columns.1.natural", "a text column"},
		{"a money sum", `{"version":4,"source":"zoo.feedings","columns":[
			{"id":"note","path":[{"field":"note"}]},
			{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum","natural":true}]}`, "columns.1.natural", "a text column"},
		{"a number option label", `{"version":4,"source":"zoo.feedings",
			"params":[{"id":"animals","type":"choice","multiple":true,
				"optionsFrom":{"source":"zoo.animals","value":[{"field":"id"}],"label":[{"field":"weight"}],"natural":true}}],
			"columns":[{"id":"note","path":[{"field":"note"}]}]}`, "params.0.optionsFrom.natural", "a text label"},
		{"a write-in column", countSheetWith(`,"natural":true`, "", ""), "columns.3.natural", "a text column"},
		{"a link column", `{"version":4,"source":"zoo.animals","columns":[
			{"id":"name","path":[{"field":"name"}]},
			{"id":"site","path":[{"link":"site"}],"natural":true}]}`, "columns.1.natural", "a text column"},
		// A reader cannot sort a hidden column or a child row column
		// (viewSortPlans), so the flag would do nothing there.
		{"a hidden text column", `{"version":4,"source":"zoo.sites","columns":[
			{"id":"region","path":[{"field":"region"}]},
			{"id":"name","path":[{"field":"name"}],"hidden":true,"natural":true}]}`, "columns.1.natural", "natural order"},
		{"a child row text column", strings.Replace(sitesWithAnimals,
			`{"id":"animal","path":[{"link":"animals","mode":"nest"},{"field":"name"}]}`,
			`{"id":"animal","path":[{"link":"animals","mode":"nest"},{"field":"name"}],"natural":true}`, 1),
			"columns.1.natural", "natural order"},
	}
	for _, c := range refused {
		t.Run(c.name, func(t *testing.T) {
			spec, _, err := Load([]byte(c.raw))
			if err != nil {
				t.Fatalf("Load: %v", err)
			}
			requireSpecError(t, Validate(z.app, spec), 400, c.at, c.want)
		})
	}
}

// A heading sort (the viewer sort, the Sort chip's too) on a natural column
// orders by the natural key of its value, in either direction; the same
// column without the flag keeps plain text order.
func TestAHeadingSortOnANaturalColumnOrdersByTheNaturalKey(t *testing.T) {
	z := newZoo(t)
	withNaturalSites(t, z)
	asc := z.run(t, "ann", naturalNameColumn, Options{Sort: []ViewSort{{Col: "name"}}}, nil)
	requireDetails(t, asc, "name", asAny(naturalOrder)...)
	desc := z.run(t, "ann", naturalNameColumn, Options{Sort: []ViewSort{{Col: "name", Dir: "desc"}}}, nil)
	requireDetails(t, desc, "name", asAny(reversed(naturalOrder))...)

	plain := detailCells(z.run(t, "ann", plainNameColumn, Options{Sort: []ViewSort{{Col: "name"}}}, nil), "name")
	if a10, a2 := slices.Index(plain, any("A-10")), slices.Index(plain, any("A-2")); a10 < 0 || a2 < 0 || a10 > a2 {
		t.Fatalf("without the flag, rows = %#v: want plain text order (A-10 before A-2)", plain)
	}
}

// withNaturalBins adds zoo.bins, whose select's option labels are "A-10",
// "A-2" and "B-1": bin n10 reads A-10, n2 reads A-2, nb reads B-1.
func withNaturalBins(t *testing.T, z *zoo) {
	t.Helper()
	bins := core.NewBaseCollection("zoo_bins")
	bins.ListRule = rule(`@request.auth.id != ""`)
	bins.Fields.Add(&core.TextField{Name: "note"}, &core.SelectField{Name: "shelf", Values: []string{"ten", "two", "b"}, MaxSelect: 1})
	z.save(t, bins)
	z.rec(t, "n10", "zoo_bins", map[string]any{"note": "n10", "shelf": "ten"})
	z.rec(t, "n2", "zoo_bins", map[string]any{"note": "n2", "shelf": "two"})
	z.rec(t, "nb", "zoo_bins", map[string]any{"note": "nb", "shelf": "b"})
	RegisterSource(Source{
		Key: "zoo.bins", Collection: "zoo_bins", Label: "Bins",
		Fields: []Field{
			{Key: "note", Label: "Note", Type: Text},
			{Key: "shelf", Label: "Shelf", Type: Select, Options: []Option{{Value: "ten", Label: "A-10"}, {Value: "two", Label: "A-2"}, {Value: "b", Label: "B-1"}}},
		},
	})
}

// A heading sort on a natural select column orders by the natural key of the
// option's label: A-2 before A-10; without the flag, by the label's text.
func TestAHeadingSortOnANaturalSelectColumnOrdersByItsLabel(t *testing.T) {
	z := newZoo(t)
	withNaturalBins(t, z)
	const spec = `{"version":4,"source":"zoo.bins","columns":[
		{"id":"note","path":[{"field":"note"}]},
		{"id":"shelf","path":[{"field":"shelf"}],"natural":true}],
		"sort":[{"col":"note","dir":"desc"}]}`
	asc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "shelf"}}}, nil)
	requireDetails(t, asc, "note", "n2", "n10", "nb")
	desc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "shelf", Dir: "desc"}}}, nil)
	requireDetails(t, desc, "note", "nb", "n10", "n2")
	plain := z.run(t, "ann", strings.Replace(spec, `,"natural":true`, ``, 1), Options{Sort: []ViewSort{{Col: "shelf"}}}, nil)
	requireDetails(t, plain, "note", "n10", "n2", "nb")
}

// A heading sort on the natural first column of a report with a detail label
// orders by the natural key of that label, as the plain sort orders by the
// label: here the label is the site's name, the column its region.
func TestAHeadingSortOnALabelledNaturalFirstColumnOrdersByTheLabel(t *testing.T) {
	z := newZoo(t)
	withNaturalSites(t, z)
	const spec = `{"version":4,"source":"zoo.sites","columns":[
		{"id":"region","path":[{"field":"region"}],"natural":true},
		{"id":"name","path":[{"field":"name"}]}],
		"sort":[{"col":"region"}],"detail":{"label":{"path":[{"field":"name"}]}}}`
	asc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "region"}}}, nil)
	requireDetails(t, asc, "name", asAny(naturalOrder)...)
	desc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "region", Dir: "desc"}}}, nil)
	requireDetails(t, desc, "name", asAny(reversed(naturalOrder))...)
	plain := detailCells(z.run(t, "ann", strings.Replace(spec, `,"natural":true`, ``, 1), Options{Sort: []ViewSort{{Col: "region"}}}, nil), "name")
	if a10, a2 := slices.Index(plain, any("A-10")), slices.Index(plain, any("A-2")); a10 < 0 || a2 < 0 || a10 > a2 {
		t.Fatalf("without the flag, rows = %#v: want the label's text order (A-10 before A-2)", plain)
	}
}

// The page cursor of a heading sort on a natural column carries the natural
// key: each page starts at the row after the last one of the page before.
func TestPage2OfANaturalHeadingSortStartsAtTheRightRow(t *testing.T) {
	z := newZoo(t)
	withNaturalSites(t, z)
	opts := Options{Limit: 2, Sort: []ViewSort{{Col: "name"}}}
	var pages [][]any
	for range 3 {
		res := z.run(t, "ann", naturalNameColumn, opts, nil)
		if res.Page == nil {
			t.Fatal("a paged run has no page")
		}
		pages = append(pages, detailCells(res, "name"))
		opts.Cursor = res.Page.Next
		if opts.Cursor == "" {
			break
		}
	}
	want := [][]any{{"A-2", "a-3"}, {"A-10", "B-1"}, {"North", "South"}}
	if !reflect.DeepEqual(pages, want) {
		t.Fatalf("pages = %#v\nwant  %#v", pages, want)
	}

	descOpts := Options{Limit: 4, Sort: []ViewSort{{Col: "name", Dir: "desc"}}}
	first := z.run(t, "ann", naturalNameColumn, descOpts, nil)
	descOpts.Cursor = first.Page.Next
	second := z.run(t, "ann", naturalNameColumn, descOpts, nil)
	requireDetails(t, second, "name", "a-3", "A-2")
}

// A blank cell under a heading sort on a natural column goes where the same
// sort puts it without the flag: an empty text is the empty key (first
// ascending, after every set value descending) and a missing value (no
// linked record) is last in either direction.
func TestABlankNaturalCellSortsWhereAHeadingSortPutsItToday(t *testing.T) {
	z := newZoo(t)
	withNaturalSites(t, z)
	z.rec(t, "sb", "zoo_sites", map[string]any{"name": "", "region": "north"})
	for key, site := range map[string]string{"an": "s10", "bo": "s2", "cy": "sb"} {
		z.rec(t, key, "zoo_animals", map[string]any{"name": key, "site": z.id(site), "owner": z.id("ann")})
	}
	// ann lists Leo (North), Zed (South), Kit (no site) and an, bo, cy.
	spec := `{"version":4,"source":"zoo.animals","columns":[
		{"id":"name","path":[{"field":"name"}]},
		{"id":"site","path":[{"link":"site"},{"field":"name"}],"natural":true}],
		"sort":[{"col":"name"}]}`
	asc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "site"}}}, nil)
	requireDetails(t, asc, "site", "", "A-2", "A-10", "North", "South", nil)
	desc := z.run(t, "ann", spec, Options{Sort: []ViewSort{{Col: "site", Dir: "desc"}}}, nil)
	requireDetails(t, desc, "site", "South", "North", "A-10", "A-2", "", nil)
	paged := Options{Limit: 2, Sort: []ViewSort{{Col: "site"}}}
	var all []any
	for {
		res := z.run(t, "ann", spec, paged, nil)
		all = append(all, detailCells(res, "site")...)
		if paged.Cursor = res.Page.Next; paged.Cursor == "" {
			break
		}
	}
	if want := []any{"", "A-2", "A-10", "North", "South", nil}; !reflect.DeepEqual(all, want) {
		t.Fatalf("paged rows = %#v\nwant %#v", all, want)
	}
}

// The CSV keeps the heading sort the reader chose on a natural column.
func TestTheCSVKeepsANaturalHeadingSort(t *testing.T) {
	s := newSavedZoo(t)
	withNaturalSites(t, s.zoo)
	rep := s.saved(t, "sites", "ann", "Sites", naturalNameColumn, false)
	var names []string
	for _, r := range csvRecords(t, s.buildCSV(t, "ann", rep.Id, `{"sort":[{"col":"name"}]}`).Bytes)[1:] {
		if r[0] != "Total" {
			names = append(names, r[0])
		}
	}
	if !slices.Equal(names, naturalOrder) {
		t.Fatalf("CSV rows = %q, want %q", names, naturalOrder)
	}
}

// sitesParam is an animals report whose Sites filter lists the sites in the
// natural order of their names.
const sitesParam = `{"version":4,"source":"zoo.animals",
	"params":[{"id":"sites","type":"choice","multiple":true,
		"optionsFrom":{"source":"zoo.sites","value":[{"field":"id"}],"label":[{"field":"name"}],"natural":true}}],
	"columns":[{"id":"name","path":[{"field":"name"}]}],
	"filter":{"op":"in","args":[{"path":[{"link":"site"}]},{"param":"sites"}]},
	"sort":[{"col":"name"}]}`

// optionsFrom.natural orders the options by the natural key of their label:
// A-2 before A-10, a blank label ("(none)") before the others (as without
// the flag), and a page cursor that starts the next page at the right option.
func TestNaturalOptionsOrderByTheNaturalKeyOfTheLabel(t *testing.T) {
	z := newZoo(t)
	withNaturalSites(t, z)
	z.rec(t, "sb", "zoo_sites", map[string]any{"name": "", "region": "north"})
	all := optionLabels(z.options(t, "ann", sitesParam, OptionsRequest{Param: "sites"}))
	if want := append([]string{"(none)"}, naturalOrder...); !slices.Equal(all, want) {
		t.Fatalf("options = %q, want %q", all, want)
	}

	first := z.options(t, "ann", sitesParam, OptionsRequest{Param: "sites", Limit: 2})
	if got := optionLabels(first); !slices.Equal(got, []string{"(none)", "A-2"}) || first.Next == "" {
		t.Fatalf("first page = %q next %q", got, first.Next)
	}
	second := z.options(t, "ann", sitesParam, OptionsRequest{Param: "sites", Limit: 2, After: first.Next})
	if got := optionLabels(second); !slices.Equal(got, []string{"a-3", "A-10"}) {
		t.Fatalf("second page = %q, want [a-3 A-10]", got)
	}

	plain := optionLabels(z.options(t, "ann", strings.Replace(sitesParam, `,"natural":true`, ``, 1), OptionsRequest{Param: "sites"}))
	if a10, a2 := slices.Index(plain, "A-10"), slices.Index(plain, "A-2"); a10 < 0 || a2 < 0 || a10 > a2 {
		t.Fatalf("without the flag, options = %q: want plain text order (A-10 before A-2)", plain)
	}
}

// A lookup's value may call natural.
func TestALookupValueMayCallNatural(t *testing.T) {
	z := newZoo(t)
	spec := `{"version":4,"source":"zoo.feedings","columns":[
		{"id":"note","path":[{"field":"note"}]},
		{"id":"key","formula":{"op":"lookup","source":"zoo.animals",
			"where":{"op":"eq","args":[{"path":[{"field":"name"}]},{"value":"Zed"}]},
			"value":{"op":"natural","args":[{"path":[{"field":"name"}]}]}}}],"sort":[{"col":"note"}]}`
	res := z.run(t, "ann", spec, Options{}, nil)
	want := NaturalKey("Zed")
	requireOrderedRows(t, spec, res, "key", want, want, want, want, want)
}
