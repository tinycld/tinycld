package reports

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

// cellMaxWidthSpec has a tablet layout whose note cell is given by cell; the
// mobile layout places the same column with no cap.
const cellMaxWidthSpec = `{"version":4,"source":"zoo.feedings","columns":[
	{"id":"animal","label":"Animal","path":[{"link":"animal"}]},
	{"id":"note","label":"Note","path":[{"field":"note"}]}],
	"display":{"columns":{"note":{"whiteSpace":"normal","lineClamp":2}},
		"layouts":[
			{"width":"tablet","tracks":3,"cells":[{"col":"animal","line":1,"span":2},%s]},
			{"width":"mobile","tracks":1,"cells":[{"col":"animal","line":1},{"col":"note","line":2}]}]}}`

func TestACellMaxWidthLoadsAndIsStoredUnchanged(t *testing.T) {
	app := withZooRegistry(t)
	raw := fmt.Sprintf(cellMaxWidthSpec, `{"col":"note","line":1,"maxWidth":"93px"}`)
	spec, _, stored := mustLoad(t, raw)
	if !reflect.DeepEqual(jsonDoc(t, []byte(raw)), jsonDoc(t, stored)) {
		t.Fatalf("stored spec differs from the posted one:\n%s", stored)
	}
	if err := Validate(app, spec); err != nil {
		t.Fatal(err)
	}
	// The cap belongs to the tablet cell only: the mobile cell of the same
	// column and the column's own fit stay without one.
	layouts := jsonDoc(t, stored).(map[string]any)["display"].(map[string]any)["layouts"].([]any)
	mobileNote := layouts[1].(map[string]any)["cells"].([]any)[1].(map[string]any)
	if _, ok := mobileNote["maxWidth"]; ok {
		t.Fatalf("the mobile note cell has a maxWidth: %v", mobileNote)
	}
	if spec.Display.Columns["note"].MaxWidth != "" {
		t.Fatalf("the note column fit has a maxWidth: %+v", spec.Display.Columns["note"])
	}
}

func TestACellMaxWidthIsChecked(t *testing.T) {
	app := withZooRegistry(t)
	const at = "display.layouts.0.cells.1.maxWidth"
	for name, c := range map[string]struct{ maxWidth, want string }{
		"a length in ch":        {`"20ch"`, "maxWidth is a length in px"},
		"a length in %":         {`"50%"`, "maxWidth is a length in px"},
		"a keyword":             {`"none"`, "maxWidth is a length in px"},
		"a length with no unit": {`"93"`, "maxWidth is a length in px"},
		"a negative length":     {`"-8px"`, "maxWidth is a length in px"},
		"zero px":               {`"0px"`, "a length in px is 1 to 4000"},
		"px above 4000":         {`"4001px"`, "a length in px is 1 to 4000"},
	} {
		t.Run(name, func(t *testing.T) {
			raw := fmt.Sprintf(cellMaxWidthSpec, `{"col":"note","line":1,"maxWidth":`+c.maxWidth+`}`)
			requireSpecError(t, Validate(app, loadSpec(t, raw)), 400, at, c.want)
		})
	}
	for name, maxWidth := range map[string]string{
		"the least px": `"1px"`,
		"the most px":  `"4000px"`,
		"a decimal px": `"92.5px"`,
	} {
		t.Run(name, func(t *testing.T) {
			raw := fmt.Sprintf(cellMaxWidthSpec, `{"col":"note","line":1,"maxWidth":`+maxWidth+`}`)
			if err := Validate(app, loadSpec(t, raw)); err != nil {
				t.Fatalf("maxWidth %s was refused: %v", maxWidth, err)
			}
		})
	}
}

func TestACellWithNoMaxWidthIsUnchanged(t *testing.T) {
	app := withZooRegistry(t)
	raw := fmt.Sprintf(cellMaxWidthSpec, `{"col":"note","line":1}`)
	spec, _, stored := mustLoad(t, raw)
	if !reflect.DeepEqual(jsonDoc(t, []byte(raw)), jsonDoc(t, stored)) {
		t.Fatalf("stored spec differs from the posted one:\n%s", stored)
	}
	if strings.Contains(string(stored), "maxWidth") {
		t.Fatalf("a spec with no cell maxWidth is stored with one:\n%s", stored)
	}
	if err := Validate(app, spec); err != nil {
		t.Fatal(err)
	}
}
