package forms

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// The fixture is the one the TypeScript engine runs; see
// core/lib/forms/__tests__/compute.test.ts.
const computedFixturePath = "../../lib/forms/fixtures/computed-fixture.json"

type computedCase struct {
	Name   string         `json:"name"`
	Values map[string]any `json:"values"`
	Expect struct {
		Values map[string]any `json:"values"`
		Absent []string       `json:"absent"`
	} `json:"expect"`
}

func loadComputedFixture(t *testing.T) (*Definition, []computedCase) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Clean(computedFixturePath))
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Definition json.RawMessage `json:"definition"`
		Cases      []computedCase  `json:"cases"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	def, err := ParseDefinition(f.Definition)
	if err != nil {
		t.Fatal(err)
	}
	return def, f.Cases
}

func TestApplyComputed_SharedFixture(t *testing.T) {
	def, cases := loadComputedFixture(t)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			out := ApplyComputed(def, nil, c.Values)
			for key, want := range c.Expect.Values {
				if !reflect.DeepEqual(out[key], want) {
					t.Errorf("%s = %#v, want %#v", key, out[key], want)
				}
			}
			for _, key := range c.Expect.Absent {
				if _, ok := out[key]; ok {
					t.Errorf("%s must be absent, got %#v", key, out[key])
				}
			}
		})
	}
}

func TestApplyComputed_DoesNotMutateItsInput(t *testing.T) {
	def, _ := loadComputedFixture(t)
	values := map[string]any{"lines": []any{map[string]any{"id": "1", "qty": 1.0, "rate": 2.0}}, "tax_pct": 0.0, "units": 1.0}
	ApplyComputed(def, nil, values)
	row := values["lines"].([]any)[0].(map[string]any)
	if _, ok := row["amount"]; ok {
		t.Fatalf("input row was mutated: %v", row)
	}
}

func TestRoundHalfAway(t *testing.T) {
	cases := []struct {
		x        float64
		decimals int
		want     float64
	}{{0.5, 0, 1}, {-0.5, 0, -1}, {2.5, 0, 3}, {-2.5, 0, -3}, {1832.6666666666667, 2, 1832.67}}
	for _, c := range cases {
		if got := RoundHalfAway(c.x, c.decimals); got != c.want {
			t.Errorf("round(%v,%d) = %v, want %v", c.x, c.decimals, got, c.want)
		}
	}
	if got := RoundHalfAway(-0.2, 0); 1/got < 0 {
		t.Errorf("negative zero returned")
	}
}

// The export (forms.RoundHalfAwayToWhole) and money.ts nudge by Number.EPSILON, so
// a decimal half such as 1.005, stored a little under it, still rounds up.
func TestRoundHalfAway_DecimalHalvesMatchTheExport(t *testing.T) {
	cases := []struct {
		x        float64
		decimals int
		want     float64
	}{
		{1.005, 2, 1.01},
		{-1.005, 2, -1.01},
		{2.675, 2, 2.68},
		{0.125, 2, 0.13},
		{1.5, 0, 2},
		{-2.5, 0, -3},
		{1.004, 2, 1.00},
		{123456789.125, 2, 123456789.13},
	}
	for _, c := range cases {
		if got := RoundHalfAway(c.x, c.decimals); got != c.want {
			t.Errorf("round(%v,%d) = %v, want %v", c.x, c.decimals, got, c.want)
		}
	}
}

// Money is exact for whole numbers up to 2^53-1: the epsilon nudge must never
// move a whole value, and a half near 2^52 moves one step only.
func TestRoundHalfAwayToWhole_LargeValuesStayExact(t *testing.T) {
	cases := []struct {
		v    float64
		want float64
	}{
		{4503599627370495, 4503599627370495},
		{-4503599627370495, -4503599627370495},
		{9007199254740991, 9007199254740991},
		{4503599627370494.5, 4503599627370495},
		{-4503599627370494.5, -4503599627370495},
	}
	for _, c := range cases {
		if got := RoundHalfAwayToWhole(c.v); got != c.want {
			t.Errorf("RoundHalfAwayToWhole(%.1f) = %.1f, want %.1f", c.v, got, c.want)
		}
	}
}

// The export and money.ts nudge was floor(|v|*(1+EPSILON)+0.5): it rounds up a
// value 2 ulp under a half too. qty 5 x price 1.001 is 5.004999999999999, and
// x100 is 500.4999999999999 (2 ulp under the half); a person expects 5.01.
func TestRoundHalfAway_TwoUlpUnderAHalfRoundsUp(t *testing.T) {
	if got := RoundHalfAwayToWhole(500.4999999999999); got != 501 {
		t.Errorf("RoundHalfAwayToWhole(500.4999999999999) = %v, want 501", got)
	}
	if got := RoundHalfAwayToWhole(-500.4999999999999); got != -501 {
		t.Errorf("RoundHalfAwayToWhole(-500.4999999999999) = %v, want -501", got)
	}
	// Variables, so the product is float64 math at run time, not an exact constant.
	qty, price := 5.0, 1.001
	if got := RoundHalfAway(qty*price, 2); got != 5.01 {
		t.Errorf("RoundHalfAway(5*1.001, 2) = %v, want 5.01", got)
	}
}

func TestRoundHalfAway_NonFiniteIsZero(t *testing.T) {
	cases := []struct {
		x        float64
		decimals int
	}{{math.Inf(1), 0}, {math.Inf(-1), 2}, {math.NaN(), 0}, {1e307, 6}, {-1e307, 6}}
	for _, c := range cases {
		if got := RoundHalfAway(c.x, c.decimals); got != 0 {
			t.Errorf("round(%v,%d) = %v, want 0", c.x, c.decimals, got)
		}
	}
}

func TestEvalCompute_CoercionAndDivision(t *testing.T) {
	scope := map[string]any{"t": "text", "n": nil, "b": true}
	cases := []struct {
		expr any
		want float64
	}{
		{map[string]any{"var": "missing"}, 0},
		{map[string]any{"var": "t"}, 0},
		{map[string]any{"var": "n"}, 0},
		{map[string]any{"var": "b"}, 1},
		{map[string]any{"div": []any{5.0, 0.0}}, 0},
		{map[string]any{"min": []any{3.0, 1.0, 2.0}}, 1},
		{map[string]any{"max": []any{3.0, 1.0, 2.0}}, 3},
	}
	for _, c := range cases {
		if got := evalCompute(c.expr, scope); got != c.want {
			t.Errorf("%v = %v, want %v", c.expr, got, c.want)
		}
	}
}
