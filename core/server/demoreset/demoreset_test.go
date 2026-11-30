package demoreset

import (
	"errors"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

func newApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	t.Cleanup(ResetForTesting)
	return app
}

// widgetsCollection is a fictional package's table.
func widgetsCollection(t *testing.T, app core.App) *core.Collection {
	t.Helper()
	c := core.NewBaseCollection("acme_widgets")
	c.Fields.Add(&core.TextField{Name: "name"})
	if err := app.Save(c); err != nil {
		t.Fatal(err)
	}
	return c
}

func count(t *testing.T, app core.App, c *core.Collection) int64 {
	t.Helper()
	n, err := app.CountRecords(c)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func TestRunCallsResetsInNameOrderOnce(t *testing.T) {
	app := newApp(t)
	var order []string
	Register("zeta", func(core.App) error { order = append(order, "zeta"); return nil })
	Register("acme", func(core.App) error { order = append(order, "acme"); return nil })
	Register("acme", func(core.App) error { order = append(order, "acme again"); return nil })

	if err := Run(app); err != nil {
		t.Fatal(err)
	}
	if len(order) != 2 || order[0] != "acme" || order[1] != "zeta" {
		t.Fatalf("ran %v, want [acme zeta]", order)
	}
}

func TestAFailedResetRollsBackEveryReset(t *testing.T) {
	app := newApp(t)
	widgets := widgetsCollection(t, app)
	r := core.NewRecord(widgets)
	r.Set("name", "kept")
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}

	Register("acme", func(txApp core.App) error {
		_, err := txApp.DB().Delete(widgets.Name, nil).Execute()
		return err
	})
	failure := errors.New("boom")
	Register("beta", func(core.App) error { return failure })

	if err := Run(app); !errors.Is(err, failure) {
		t.Fatalf("Run = %v, want the failure", err)
	}
	if n := count(t, app, widgets); n != 1 {
		t.Fatalf("%d widgets, want the delete rolled back", n)
	}
}

func TestRunWithNoResetsDoesNothing(t *testing.T) {
	if err := Run(newApp(t)); err != nil {
		t.Fatal(err)
	}
}
