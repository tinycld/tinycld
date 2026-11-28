package reports

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// costBelowZero holds for a feeding whose own cost is below zero: it reads a
// row field, so it is blank above the detail rows.
const costBelowZero = `{"op":"lt","args":[{"path":[{"field":"cost"}]},{"value":0}]}`

// toneByAnimal groups the reader's feedings by animal (open, with subtotals);
// %s is the rest of the cost column's JSON.
const toneByAnimal = `{"version":4,"source":"zoo.feedings","columns":[
	{"id":"animal","path":[{"link":"animal"}]},
	{"id":"note","path":[{"field":"note"}]},
	{"id":"cost","path":[{"field":"cost"}],"aggregate":"sum"%s}],
	"groups":[{"id":"g","col":"animal","open":true,"subtotals":true}],
	"sort":[{"col":"note"}]}`

func toneOn(when, tone string) string {
	return fmt.Sprintf(toneByAnimal, fmt.Sprintf(`,"tone":{"when":%s,"tone":%q}`, when, tone))
}

// toneZoo is the zoo with one feeding of Leo below zero, and Zed's feedings
// below zero in sum (700 + 300 - 2000), so a group row whose total is below
// zero shows that the condition reads the row's own field, not the total.
func toneZoo(t *testing.T) *zoo {
	t.Helper()
	z := newZoo(t)
	z.feeding(t, "n1", z.recs["leo"], -500, "2026-04-01", 10)
	z.feeding(t, "n2", z.recs["zed"], -2000, "2026-04-02", 10)
	return z
}

// toneLoadOrValidate is the refusal of a spec: Load's, else Validate's.
func toneLoadOrValidate(t *testing.T, z *zoo, raw string) error {
	t.Helper()
	spec, _, err := Load([]byte(raw))
	if err != nil {
		return err
	}
	return Validate(z.app, spec)
}

func TestAToneMarksTheDetailRowsUnderItsCondition(t *testing.T) {
	z := toneZoo(t)
	res := z.run(t, "ann", toneOn(costBelowZero, ToneWarning), Options{}, nil)
	marked := map[string]bool{}
	for _, r := range res.Rows {
		tone, has := r.Cells["cost@tone"]
		if r.Kind != KindDetail {
			if has {
				t.Fatalf("the %s row %q has the cell cost@tone = %#v", r.Kind, r.Label, tone)
			}
			continue
		}
		note, _ := r.Cells["note"].(string)
		below := note == "n1" || note == "n2"
		switch {
		case below && tone != "warning":
			t.Fatalf("detail %s (below zero): cost@tone = %#v (present %v), want \"warning\"", note, tone, has)
		case !below && has:
			t.Fatalf("detail %s (not below zero) has cost@tone = %#v", note, tone)
		}
		if has {
			marked[note] = true
		}
	}
	if len(marked) != 2 {
		t.Fatalf("toned detail rows = %v, want n1 and n2", marked)
	}
	// Zed's group total is below zero, and still its rows carry no tone.
	if zed := oneRow(t, res, KindGroup, "Zed"); zed.Cells["cost"] != int64(-1000) {
		t.Fatalf("Zed's group cost = %#v, want -1000 (the case this test needs)", zed.Cells["cost"])
	}
}

func TestEachToneNameIsWrittenAsItsCell(t *testing.T) {
	z := toneZoo(t)
	for _, tone := range []string{ToneWarning, ToneDanger, ToneMuted} {
		t.Run(tone, func(t *testing.T) {
			res := z.run(t, "ann", toneOn(costBelowZero, tone), Options{}, nil)
			for _, r := range res.Rows {
				if r.Kind == KindDetail && r.Cells["note"] == "n1" && r.Cells["cost@tone"] != tone {
					t.Fatalf("n1: cost@tone = %#v, want %q", r.Cells["cost@tone"], tone)
				}
			}
		})
	}
	if ToneWarning != "warning" || ToneDanger != "danger" || ToneMuted != "muted" {
		t.Fatalf("tone names = %q %q %q", ToneWarning, ToneDanger, ToneMuted)
	}
}

func TestToneRefusals(t *testing.T) {
	z := newZoo(t)
	hidden := strings.Replace(toneOn(costBelowZero, "warning"),
		`{"id":"note","path":[{"field":"note"}]}`,
		`{"id":"note","path":[{"field":"note"}],"hidden":true,"tone":{"when":`+costBelowZero+`,"tone":"warning"}}`, 1)
	// A write-in column's cell is blank, and cells never tones it: a tone on
	// it would not show (countSheetWith is writein_test.go's).
	writeIn := countSheetWith(`,"tone":{"when":`+costBelowZero+`,"tone":"warning"}`, "", "")
	pivotCell := strings.Replace(fmt.Sprintf(costBySpeciesAndMonth, ""), `"aggregate":"sum"}]`,
		`"aggregate":"sum","tone":{"when":`+costBelowZero+`,"tone":"warning"}}]`, 1)
	childRow := `{"version":4,"source":"zoo.animals","columns":[
		{"id":"name","path":[{"field":"name"}]},
		{"id":"cost","path":[{"link":"feedings","mode":"nest"},{"field":"cost"}],
		 "tone":{"when":{"op":"eq","args":[{"value":1},{"value":1}]},"tone":"warning"}}]}`
	cases := map[string]struct{ spec, at, want string }{
		"unknown tone":            {toneOn(costBelowZero, "loud"), "columns.2.tone.tone", "warning, danger or muted"},
		"blank tone":              {toneOn(costBelowZero, ""), "columns.2.tone.tone", "warning, danger or muted"},
		"not a condition":         {toneOn(`{"value":3}`, "warning"), "columns.2.tone.when", "a condition"},
		"a hidden column's":       {hidden, "columns.1.tone", "hidden"},
		"a write-in column's":     {writeIn, "columns.3.tone", "write-in"},
		"a pivot's cell column's": {pivotCell, "columns.1.tone", "a pivot's cell column shows as the pivot's columns, so it has no tone"},
		"a child row column's":    {childRow, "columns.1.tone", "a child row column has no tone"},
		"no when":                 {fmt.Sprintf(toneByAnimal, `,"tone":{"tone":"warning"}`), "columns.2.tone.when", "a tone has a when: a condition"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			requireSpecError(t, toneLoadOrValidate(t, z, c.spec), 400, c.at, c.want)
		})
	}
}

// A spec with no tone runs as before: no row carries a tone cell, and a tone
// whose condition never holds leaves the result JSON byte-equal to the run
// without it. (testdata/ledger_scale.golden.json pins the whole output of the
// balance specs, which carry no tone, across this change.)
func TestASpecWithNoToneHasNoToneCells(t *testing.T) {
	z := toneZoo(t)
	plain := fmt.Sprintf(toneByAnimal, "")
	res := z.run(t, "ann", plain, Options{}, nil)
	raw, err := json.Marshal(res)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "@tone") {
		t.Fatalf("a run with no tone has a tone cell:\n%s", raw)
	}
	never := `{"op":"lt","args":[{"path":[{"field":"cost"}]},{"value":-1000000}]}`
	toned, err := json.Marshal(z.run(t, "ann", toneOn(never, "warning"), Options{}, nil))
	if err != nil {
		t.Fatal(err)
	}
	if string(toned) != string(raw) {
		t.Fatalf("a tone that never holds changes the result\nwith  %s\nwithout %s", toned, raw)
	}
}
