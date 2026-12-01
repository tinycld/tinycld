package automation

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/readonly"
	"tinycld.org/core/readonly/readonlytest"
)

// readOnlyWorker builds a second, unstarted engine over engineApp's app and
// runs its worker by hand, so the test owns the worker's context and learns
// (through waiting) when the worker has reached the read-only wait. The
// event targets a disabled rule by RuleID: engineApp's own engine dispatches
// only enabled rules, so it cannot run this rule behind the test's back.
// ran receives readonly.Active(app) as seen by the rule's action.
func readOnlyWorker(t *testing.T) (w *Engine, ev event, waiting <-chan struct{}, ran <-chan bool, cancel context.CancelFunc) {
	t.Helper()
	app, eng, u := engineApp(t)

	ranCh := make(chan bool, 1)
	prev, hadPrev := actionHandler("tickets:boom")
	t.Cleanup(func() {
		if hadPrev {
			RegisterAction("tickets:boom", prev)
			return
		}
		registryMu.Lock()
		delete(actionHandlers, "tickets:boom")
		registryMu.Unlock()
	})
	RegisterAction("tickets:boom", func(core.App, ActionRequest) error {
		ranCh <- readonly.Active(app)
		return nil
	})
	rule := makeRule(t, app, u.Id, "org", nil, []any{map[string]any{"ref": "tickets:boom"}}, 0, false)
	rule.Set("enabled", false)
	if err := app.Save(rule); err != nil {
		t.Fatal(err)
	}
	col, _ := app.FindCollectionByNameOrId("tickets")
	rec := core.NewRecord(col)
	rec.Set("title", "t")
	rec.Set("user", u.Id)
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
	trigger, _, _ := eng.defs.Trigger("tickets:ticket-created")

	// Buffered: the worker's send must not be lost if the test is not yet
	// receiving.
	waitingCh := make(chan struct{}, 1)
	w = NewEngine(app, eng.defs)
	w.waitWritable = func(ctx context.Context) error {
		if readonly.Active(app) {
			select {
			case waitingCh <- struct{}{}:
			default:
			}
		}
		return readonly.WaitInactive(ctx, app)
	}
	ctx, cancelFn := context.WithCancel(context.Background())
	go w.worker(ctx)
	// Runs before engineApp's cleanup (LIFO), so the worker is gone before
	// the app's database closes.
	t.Cleanup(func() {
		cancelFn()
		<-w.done
	})
	return w, event{TriggerRef: "tickets:ticket-created", Trigger: trigger, Record: rec, RuleID: rule.Id}, waitingCh, ranCh, cancelFn
}

func TestWorkerHoldsAnEventUntilReadOnlyEnds(t *testing.T) {
	w, ev, waiting, ran, _ := readOnlyWorker(t)
	readonly.Enter(w.app)
	t.Cleanup(func() { readonly.Leave(w.app) })

	w.enqueue(ev)
	select {
	case <-waiting:
	case <-time.After(5 * time.Second):
		t.Fatal("the worker did not wait for read-only mode to end before dispatching")
	}
	// The worker is now parked in the wait, so the action cannot have run.
	select {
	case <-ran:
		t.Fatal("the event was dispatched while the server was read-only")
	default:
	}

	readonly.Leave(w.app)
	select {
	case active := <-ran:
		if active {
			t.Fatal("the action ran while the server was read-only")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the held event was never dispatched after read-only mode ended")
	}
}

func TestWorkerStopsOnShutdownWhileReadOnly(t *testing.T) {
	w, ev, waiting, ran, cancel := readOnlyWorker(t)
	readonly.Enter(w.app)
	t.Cleanup(func() { readonly.Leave(w.app) })
	logs := readonlytest.CaptureLogs(t)

	w.enqueue(ev)
	select {
	case <-waiting:
	case <-time.After(5 * time.Second):
		t.Fatal("the worker did not wait for read-only mode to end before dispatching")
	}
	cancel()
	select {
	case <-w.done:
	case <-time.After(5 * time.Second):
		t.Fatal("the worker did not stop on shutdown while it waited")
	}
	select {
	case <-ran:
		t.Fatal("a worker stopped by shutdown must not dispatch the event it held")
	default:
	}
	r, ok := readonlytest.Find(logs(), "shutting down while read-only: dropping held events")
	if !ok || r.Level != slog.LevelWarn || r.Attrs["dropped"] != "1" {
		t.Fatalf("want one Warn naming 1 dropped event, got %+v (found %v)", r, ok)
	}
}
