package reports

import (
	"slices"
	"strings"
	"testing"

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
