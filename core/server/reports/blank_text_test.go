package reports

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Column.BlankText (columns[].blankText): where the column's own value is
// NULL, the cell shows the text. The value, the sort key and the page cursor
// stay NULL; the result carries the text in the cell <id>@blank, next to the
// NULL <id> cell. A column's own value is its detail row cell, and the group
// row cell of a group-only column (the value it reads names the group). A
// subtotal, total, computed or opening row, and a group row's total, never
// show it.

// blankSiteText is the site column's blank text in these tests.
const blankSiteText = "No site"

// blankSites lists the animals with their site's name, sorted by name; Kit
// has no site, so its site cell is NULL. %s is the rest of the site column.
const blankSites = `{"version":4,"source":"zoo.animals","columns":[
	{"id":"name","path":[{"field":"name"}]},
	{"id":"site","label":"Site","path":[{"link":"site"},{"field":"name"}],"blankText":"No site"%s}],
	"sort":[{"col":"name"}]}`

func blankSitesWith(rest string) string { return fmt.Sprintf(blankSites, rest) }

// withBlankSiteAnimals gives ann two more animals, at sites A-10 and A-2, so
// a heading sort on the site has a natural order to show: ann lists an
// (A-10), bo (A-2), Kit (no site), Leo (North) and Zed (South).
func withBlankSiteAnimals(t *testing.T, z *zoo) {
	t.Helper()
	withNaturalSites(t, z)
	z.rec(t, "an", "zoo_animals", map[string]any{"name": "an", "site": z.id("s10"), "owner": z.id("ann")})
	z.rec(t, "bo", "zoo_animals", map[string]any{"name": "bo", "site": z.id("s2"), "owner": z.id("ann")})
}

// blankLoadOrValidate is the refusal of a spec: Load's, else Validate's.
func blankLoadOrValidate(t *testing.T, z *zoo, raw string) error {
	t.Helper()
	spec, _, err := Load([]byte(raw))
	if err != nil {
		return err
	}
	return Validate(z.app, spec)
}

// detailByName is each detail row of a run by its name cell.
func detailByName(t *testing.T, res *Result) map[string]Row {
	t.Helper()
	out := map[string]Row{}
	for _, r := range res.Rows {
		if r.Kind == KindDetail {
			name, _ := r.Cells["name"].(string)
			out[name] = r
		}
	}
	return out
}

func TestABlankTextIsCheckedAsAColumnText(t *testing.T) {
	z := newZoo(t)
	accepted := map[string]string{
		"a text path":    blankSitesWith(""),
		"with natural":   blankSitesWith(`,"natural":true`),
		"forty letters":  strings.Replace(blankSitesWith(""), `"No site"`, `"`+strings.Repeat("é", 40)+`"`, 1),
		"a text formula": `{"version":4,"source":"zoo.animals","columns":[{"id":"name","path":[{"field":"name"}]},{"id":"low","formula":{"op":"lower","args":[{"path":[{"link":"site"},{"field":"name"}]}]},"blankText":"None"}]}`,
		// A figure may say why it has no value ("n/a").
		"a number path": `{"version":4,"source":"zoo.animals","columns":[{"id":"name","path":[{"field":"name"}]},{"id":"w","path":[{"field":"weight"}],"blankText":"n/a"}]}`,
		// A group-only column's group cell is its own value.
		"a group-only column": `{"version":4,"source":"zoo.feedings","columns":[
			{"id":"animal","path":[{"link":"animal"}]},
			{"id":"siteName","path":[{"link":"animal"},{"link":"site"},{"field":"name"}],"detail":"blank","blankText":"No site"}],
			"groups":[{"id":"g","col":"animal"}]}`,
	}
	for name, raw := range accepted {
		t.Run(name, func(t *testing.T) {
			if err := blankLoadOrValidate(t, z, raw); err != nil {
				t.Fatalf("refused: %v", err)
			}
		})
	}
	refused := []struct{ name, raw, at, want string }{
		{"empty", strings.Replace(blankSitesWith(""), `"No site"`, `""`, 1), "columns.1.blankText", "a blank text is not empty"},
		{"only spaces", strings.Replace(blankSitesWith(""), `"No site"`, `"   "`, 1), "columns.1.blankText", "a blank text is not empty"},
		{"a space at its start", strings.Replace(blankSitesWith(""), `"No site"`, `" No site"`, 1), "columns.1.blankText", "a blank text has no space at its start or end"},
		{"a space at its end", strings.Replace(blankSitesWith(""), `"No site"`, `"No site "`, 1), "columns.1.blankText", "a blank text has no space at its start or end"},
		{"41 letters", strings.Replace(blankSitesWith(""), `"No site"`, `"`+strings.Repeat("é", 41)+`"`, 1), "columns.1.blankText", "a blank text has at most 40 characters"},
		// A write-in cell is NULL for the reader to write on: a text would fill it.
		{"a write-in column", countSheetWith(`,"blankText":"None"`, "", ""), "columns.3.blankText", "a write-in column has no blank text"},
		// A hidden column has no cell to show the text in.
		{"a hidden column", strings.Replace(blankSitesWith(""), `"blankText":"No site"`, `"blankText":"No site","hidden":true`, 1), "columns.1.blankText", "a hidden column has no blank text"},
		// A figure blank on detail rows has only totals, which never show it.
		{"a figure blank on detail rows", `{"version":4,"source":"zoo.feedings","columns":[
			{"id":"animal","path":[{"link":"animal"}]},
			{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum","detail":"blank","blankText":"None"}],
			"groups":[{"id":"g","col":"animal"}]}`, "columns.1.blankText", "a column blank on detail rows has a blank text only when it names the group"},
		// A pivot's cell column shows as the pivot's columns, never as its own cell.
		{"a pivot's cell column", `{"version":4,"source":"zoo.animals","columns":[
			{"id":"species","path":[{"field":"species"}]},
			{"id":"weight","path":[{"field":"weight"}],"aggregate":"sum","blankText":"None"}],
			"groups":[{"id":"g","col":"species"}],
			"pivot":{"path":[{"link":"site"}],"cell":"weight"}}`, "columns.1.blankText", "a pivot's cell column shows as the pivot's columns, so it has no blank text"},
	}
	for _, c := range refused {
		t.Run(c.name, func(t *testing.T) {
			requireSpecError(t, blankLoadOrValidate(t, z, c.raw), 400, c.at, c.want)
		})
	}
}

// A NULL value keeps its NULL cell and gets the text in <id>@blank; a set
// value gets no <id>@blank cell.
func TestARunGivesTheBlankTextBesideTheNullValue(t *testing.T) {
	z := newZoo(t)
	res := z.run(t, "ann", blankSitesWith(""), Options{}, nil)
	rows := detailByName(t, res)
	kit, ok := rows["Kit"]
	if !ok {
		t.Fatalf("no detail row for Kit in %+v", res.Rows)
	}
	if v, has := kit.Cells["site"]; !has || v != nil {
		t.Fatalf("Kit's site cell = %#v (present %v), want a NULL value", v, has)
	}
	if got := kit.Cells["site@blank"]; got != blankSiteText {
		t.Fatalf("Kit's site@blank cell = %#v, want %q", got, blankSiteText)
	}
	for _, name := range []string{"Leo", "Zed"} {
		if v, has := rows[name].Cells["site@blank"]; has {
			t.Fatalf("%s has a site and a site@blank cell %#v", name, v)
		}
	}
}

// A spec without blankText is unchanged: the run with it differs only by the
// <id>@blank cells of the NULL values.
func TestABlankTextChangesOnlyTheBlankCells(t *testing.T) {
	z := newZoo(t)
	with := z.run(t, "ann", blankSitesWith(""), Options{}, nil)
	without := z.run(t, "ann", strings.Replace(blankSitesWith(""), `,"blankText":"No site"`, ``, 1), Options{}, nil)
	marks := 0
	for _, r := range without.Rows {
		for key := range r.Cells {
			if strings.HasSuffix(key, "@blank") {
				t.Fatalf("without blankText the %s row %q has the cell %s", r.Kind, r.Label, key)
			}
		}
	}
	stripped := make([]Row, len(with.Rows))
	for i, r := range with.Rows {
		r.Cells = maps.Clone(r.Cells)
		for key := range r.Cells {
			if strings.HasSuffix(key, "@blank") {
				marks++
				delete(r.Cells, key)
			}
		}
		stripped[i] = r
	}
	if marks != 1 {
		t.Fatalf("%d @blank cells, want Kit's one", marks)
	}
	if !reflect.DeepEqual(stripped, without.Rows) {
		t.Fatalf("rows with blankText, less the @blank cells =\n%+v\nwant the rows without it\n%+v", stripped, without.Rows)
	}
	if !reflect.DeepEqual(with.Columns, without.Columns) {
		t.Fatalf("columns with blankText =\n%+v\nwant\n%+v", with.Columns, without.Columns)
	}
}

// A heading sort, plain or natural, in either direction, puts the NULL value
// last: the blank text is not a sort key. A paged run's cursor carries the
// NULL, so the last page ends with Kit and its text.
func TestAHeadingSortPutsTheBlankTextRowLast(t *testing.T) {
	z := newZoo(t)
	withBlankSiteAnimals(t, z)
	cases := []struct {
		name, rest, dir string
		want            []any
	}{
		{"plain ascending", "", "", []any{"A-10", "A-2", "North", "South", nil}},
		{"plain descending", "", "desc", []any{"South", "North", "A-2", "A-10", nil}},
		{"natural ascending", `,"natural":true`, "", []any{"A-2", "A-10", "North", "South", nil}},
		{"natural descending", `,"natural":true`, "desc", []any{"South", "North", "A-10", "A-2", nil}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			spec := blankSitesWith(c.rest)
			sort := []ViewSort{{Col: "site", Dir: c.dir}}
			res := z.run(t, "ann", spec, Options{Sort: sort}, nil)
			requireDetails(t, res, "site", c.want...)
			requireDetails(t, res, "site@blank", nil, nil, nil, nil, blankSiteText)

			paged := Options{Limit: 2, Sort: sort}
			var values, texts []any
			for range 5 {
				page := z.run(t, "ann", spec, paged, nil)
				values = append(values, detailCells(page, "site")...)
				texts = append(texts, detailCells(page, "site@blank")...)
				if paged.Cursor = page.Page.Next; paged.Cursor == "" {
					break
				}
			}
			if !reflect.DeepEqual(values, c.want) {
				t.Fatalf("paged sites = %#v\nwant %#v", values, c.want)
			}
			if want := []any{nil, nil, nil, nil, blankSiteText}; !reflect.DeepEqual(texts, want) {
				t.Fatalf("paged site@blank = %#v\nwant %#v", texts, want)
			}
		})
	}
}

// blankGroups groups the reader's feedings by animal (open, with subtotals).
// siteName is group-only: it reads the group's record (the animal), so its
// group cell is the animal's site's name, NULL for Kit. A plain path would
// have no value on any group row. note is a detail text; cost a sum.
const blankGroups = `{"version":4,"source":"zoo.feedings","columns":[
	{"id":"animal","path":[{"link":"animal"}]},
	{"id":"siteName","formula":{"record":"g","path":[{"link":"site"},{"field":"name"}]},"detail":"blank","blankText":"No site"},
	{"id":"note","path":[{"field":"note"}],"blankText":"No note"},
	{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum","blankText":"None"}],
	"groups":[{"id":"g","col":"animal","open":true,"subtotals":true}],
	"sort":[{"col":"note"}]}`

// The rule above the detail rows: a group-only column's NULL group cell shows
// its text; no subtotal or total row, and no group row's total, does.
func TestAGroupRowShowsTheBlankTextOnlyForItsOwnValue(t *testing.T) {
	z := newZoo(t)
	// ann keeps Kit, who has no site, so Kit's group names no site.
	z.rec(t, "k5", "zoo_keepers", map[string]any{"user": z.id("ann"), "animal": z.id("kit")})
	res := z.run(t, "ann", blankGroups, Options{}, nil)
	kitGroups := 0
	sited := map[string]any{"Leo": "North", "Zed": "South"}
	for _, r := range res.Rows {
		text, has := r.Cells["siteName@blank"]
		if want, ok := sited[r.Label]; ok && r.Kind == KindGroup {
			if got := r.Cells["siteName"]; got != want {
				t.Fatalf("%s's group row siteName = %#v, want %q", r.Label, got, want)
			}
			delete(sited, r.Label)
		}
		if r.Kind == KindGroup && r.Label == "Kit" {
			kitGroups++
			if v, present := r.Cells["siteName"]; !present || v != nil {
				t.Fatalf("Kit's group row siteName = %#v (present %v), want a NULL value", v, present)
			}
			if text != blankSiteText {
				t.Fatalf("Kit's group row siteName@blank = %#v, want %q", text, blankSiteText)
			}
		} else if has {
			t.Fatalf("the %s row %q has siteName@blank = %#v", r.Kind, r.Label, text)
		}
		for _, key := range []string{"note@blank", "cost@blank"} {
			if v, has := r.Cells[key]; has {
				t.Fatalf("the %s row %q has %s = %#v", r.Kind, r.Label, key, v)
			}
		}
	}
	if len(sited) != 0 {
		t.Fatalf("no group row for %v (labels: %v)", sited, rowsOf(res, "label"))
	}
	if kitGroups != 1 {
		t.Fatalf("%d group rows for Kit, want 1 (labels: %v)", kitGroups, rowsOf(res, "label"))
	}
}

// When the blank text column is the first column, the detail row's label is
// the text (the label stands in for that cell), and the cell stays NULL.
func TestTheFirstColumnsBlankTextIsTheRowsLabel(t *testing.T) {
	z := newZoo(t)
	spec := `{"version":4,"source":"zoo.animals","columns":[
		{"id":"site","path":[{"link":"site"},{"field":"name"}],"blankText":"No site"},
		{"id":"name","path":[{"field":"name"}]}],
		"sort":[{"col":"name"}]}`
	res := z.run(t, "ann", spec, Options{}, nil)
	kit, ok := detailByName(t, res)["Kit"]
	if !ok {
		t.Fatalf("no detail row for Kit in %+v", res.Rows)
	}
	if kit.LabelColumn != "site" || kit.Label != blankSiteText {
		t.Fatalf("Kit's row label = %q (column %q), want %q of site", kit.Label, kit.LabelColumn, blankSiteText)
	}
	if v := kit.Cells["site"]; v != nil {
		t.Fatalf("Kit's site cell = %#v, want NULL", v)
	}
}

// buildBlankExport reads a saved report as ann in format, with options as the
// run endpoint takes them.
func buildBlankExport(t *testing.T, s *savedZoo, reportID, format, options string) *exportFile {
	t.Helper()
	var body exportBody
	raw := fmt.Sprintf(`{"reportId":%q,"params":{},"options":%s,"format":%q,"hour12":false}`, reportID, options, format)
	if err := json.Unmarshal([]byte(raw), &body); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	re := &core.RequestEvent{App: s.app, Auth: s.recs["ann"]}
	re.Request = httptest.NewRequest(http.MethodPost, exportURL, nil)
	re.Response = httptest.NewRecorder()
	file, err := buildExport(re, body)
	if err != nil {
		t.Fatalf("buildExport %s: %v", format, err)
	}
	return file
}

// The CSV writes the text in the NULL cell and keeps the heading sort, the
// blank row last.
func TestTheCSVWritesTheBlankText(t *testing.T) {
	s := newSavedZoo(t)
	rep := s.saved(t, "blank-sites", "ann", "Blank Sites", blankSitesWith(`,"natural":true`), false)
	for _, dir := range []string{"asc", "desc"} {
		file := buildBlankExport(t, s, rep.Id, "csv", fmt.Sprintf(`{"sort":[{"col":"site","dir":%q}]}`, dir))
		records := csvRecords(t, file.Bytes)
		var details [][]string
		for _, r := range records[1:] {
			if r[0] != "Total" {
				details = append(details, r)
			}
		}
		want := [][]string{{"Leo", "North"}, {"Zed", "South"}, {"Kit", blankSiteText}}
		if dir == "desc" {
			want = [][]string{{"Zed", "South"}, {"Leo", "North"}, {"Kit", blankSiteText}}
		}
		if !reflect.DeepEqual(details, want) {
			t.Fatalf("%s: CSV rows = %q, want %q", dir, details, want)
		}
	}
}

// The first column's blank text is the CSV's label field too.
func TestTheCSVLabelsAFirstColumnBlankWithItsText(t *testing.T) {
	s := newSavedZoo(t)
	spec := `{"version":4,"source":"zoo.animals","columns":[
		{"id":"site","label":"Site","path":[{"link":"site"},{"field":"name"}],"blankText":"No site"},
		{"id":"name","label":"Name","path":[{"field":"name"}]}],
		"sort":[{"col":"name"}]}`
	rep := s.saved(t, "blank-first", "ann", "Blank First", spec, false)
	records := csvRecords(t, buildBlankExport(t, s, rep.Id, "csv", `{}`).Bytes)
	found := false
	for _, r := range records[1:] {
		if len(r) > 1 && r[1] == "Kit" {
			found = true
			if r[0] != blankSiteText {
				t.Fatalf("Kit's CSV label = %q, want %q", r[0], blankSiteText)
			}
		}
	}
	if !found {
		t.Fatalf("no Kit row in %q", records)
	}
}

// The Excel file writes the text as a string cell in the NULL cell.
func TestTheXLSXWritesTheBlankText(t *testing.T) {
	s := newSavedZoo(t)
	rep := s.saved(t, "blank-sites", "ann", "Blank Sites", blankSitesWith(""), false)
	sheet := sheetOf(t, buildBlankExport(t, s, rep.Id, "xlsx", `{}`).Bytes)
	site := headingColumn(t, sheet, "Site")
	for row := 7; row <= len(sheet.Cells); row++ {
		first := sheetCell(sheet, row, 1)
		if first.Value.S != "Kit" {
			continue
		}
		if got := sheetString(t, sheet, row, site); got != blankSiteText {
			t.Fatalf("Kit's Site cell = %q, want %q", got, blankSiteText)
		}
		return
	}
	t.Fatalf("no Kit row in the sheet %+v", sheet.Cells)
}

// The PDF prints the text in the NULL cell.
func TestThePDFPrintsTheBlankText(t *testing.T) {
	hermeticExportFonts(t)
	s := newSavedZoo(t)
	rep := s.saved(t, "blank-sites", "ann", "Blank Sites", blankSitesWith(""), false)
	// The PDF's text is read back by column, not by row, so the row check reads
	// the page the PDF is made of (export_pdf.html): the export data the PDF
	// writer gets, as exportPDFHTML lays it out.
	saved := exportWriters["pdf"]
	t.Cleanup(func() { exportWriters["pdf"] = saved })
	var got *exportData
	capture := saved
	capture.Write = func(ctx context.Context, d *exportData) ([]byte, error) {
		got = d
		return saved.Write(ctx, d)
	}
	exportWriters["pdf"] = capture
	text, _ := pdfTextOf(t, buildBlankExport(t, s, rep.Id, "pdf", `{"today":"2026-11-16","timeZone":"UTC"}`).Bytes)
	if !strings.Contains(text, blankSiteText) {
		t.Fatalf("no %q in the PDF text\n%s", blankSiteText, text)
	}
	if got == nil {
		t.Fatal("the PDF writer got no export data")
	}
	page := pdfHTML(t, got)
	rows := regexp.MustCompile(`(?s)<tr[^>]*><td[^>]*>(Kit|Leo|Zed)</td>(.*?)</tr>`).FindAllStringSubmatch(page, -1)
	cells := map[string]string{}
	for _, r := range rows {
		cells[r[1]] = r[2]
	}
	if row, ok := cells["Kit"]; !ok || !strings.Contains(row, ">"+blankSiteText+"</td>") {
		t.Fatalf("Kit's row cells = %q (found %v), want a %q cell\npage:\n%s", row, ok, blankSiteText, page)
	}
	for _, name := range []string{"Leo", "Zed"} {
		if row, ok := cells[name]; !ok || strings.Contains(row, blankSiteText) {
			t.Fatalf("%s's row cells = %q (found %v), want its site and no %q", name, row, ok, blankSiteText)
		}
	}
}

// A group by a column with a blank text labels the group of its NULL value
// with the text, in place of (none), and that group's subtotal "Total <text>".
// The group key stays NULL. A group of a set value keeps its value's label.
func TestAGroupOfTheNullValueIsLabelledWithTheBlankText(t *testing.T) {
	z := newZoo(t)
	spec := `{"version":4,"source":"zoo.animals","columns":[
		{"id":"site","path":[{"link":"site"},{"field":"name"}],"blankText":"No site"},
		{"id":"name","path":[{"field":"name"}]},
		{"id":"weight","path":[{"field":"weight"}],"aggregate":"sum"}],
		"groups":[{"id":"g","col":"site","subtotals":true}],
		"sort":[{"col":"name"}]}`
	res := z.run(t, "ann", spec, Options{ExpandAll: true}, nil)
	labels := map[string]map[string]bool{KindGroup: {}, KindSubtotal: {}}
	for _, r := range res.Rows {
		if r.Label == blankLabel || r.Label == "Total "+blankLabel {
			t.Fatalf("the %s row is labelled %q, want the blank text (labels: %v)", r.Kind, r.Label, rowsOf(res, "label"))
		}
		if labels[r.Kind] == nil {
			continue
		}
		labels[r.Kind][r.Label] = true
		if r.Label != blankSiteText && r.Label != "Total "+blankSiteText {
			continue
		}
		if len(r.GroupKey) != 1 || r.GroupKey[0] != nil {
			t.Fatalf("the %s row %q has the group key %#v, want [NULL]", r.Kind, r.Label, r.GroupKey)
		}
	}
	for _, want := range []string{"North", "South", blankSiteText} {
		if !labels[KindGroup][want] {
			t.Fatalf("no group row labelled %q (labels: %v)", want, rowsOf(res, "label"))
		}
	}
	for _, want := range []string{"Total North", "Total South", "Total " + blankSiteText} {
		if !labels[KindSubtotal][want] {
			t.Fatalf("no subtotal row labelled %q (labels: %v)", want, rowsOf(res, "label"))
		}
	}
}
