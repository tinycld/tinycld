package realtime

import (
	"context"
	"log/slog"
	"sync"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

// A supervised drain runs its begin handlers inside the terminate, after the
// broker's own terminate hook has stored every document and sealed it. The
// drain's suspend then finds the broker stopped, which is the expected order,
// not a fault to report (TINYCLD-4V).
func TestDrainAfterTerminateReportsNothing(t *testing.T) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	Register(app, Options{})
	app.Cleanup() // the terminate: realtime's hook stops the broker

	rec := &levelRecorder{}
	prev := slog.Default()
	slog.SetDefault(slog.New(rec))
	t.Cleanup(func() { slog.SetDefault(prev) })

	BrokerFor(app).beginDrain()

	if msgs := rec.atOrAbove(slog.LevelWarn); len(msgs) > 0 {
		t.Fatalf("drain after terminate logged %q at Warn or above", msgs)
	}
}

type levelRecorder struct {
	mu   sync.Mutex
	recs []slog.Record
}

func (r *levelRecorder) Enabled(context.Context, slog.Level) bool { return true }
func (r *levelRecorder) WithAttrs([]slog.Attr) slog.Handler       { return r }
func (r *levelRecorder) WithGroup(string) slog.Handler            { return r }
func (r *levelRecorder) Handle(_ context.Context, rec slog.Record) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.recs = append(r.recs, rec)
	return nil
}

func (r *levelRecorder) atOrAbove(l slog.Level) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []string
	for _, rec := range r.recs {
		if rec.Level >= l {
			out = append(out, rec.Message)
		}
	}
	return out
}
