package installjob

import (
	"encoding/json"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"strings"
	"sync"
	"testing"
)

// The property the whole package exists for: two callers racing to start an
// operation, and exactly one winning. Before this package the state was a
// package-level var in one composition's package, so a second composition got
// its own empty copy and BOTH would have believed they won.
//
// RUN THIS UNDER -race. Verified: deleting Claim's lock still passes a plain
// `go test` (the window is too narrow to lose reliably) and fails immediately
// under -race. A green run without the flag proves nothing about the interlock.
func TestClaim_OnlyOneWinnerUnderRace(t *testing.T) {
	app := newApp(t)

	const racers = 32
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		won  int
		lost int
	)
	start := make(chan struct{})

	for i := 0; i < racers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			_, ok := Claim(app, New("install", "acme", "@tinycld/acme"))
			mu.Lock()
			defer mu.Unlock()
			if ok {
				won++
			} else {
				lost++
			}
		}()
	}
	close(start)
	wg.Wait()

	if won != 1 {
		t.Fatalf("claims that won = %d, want exactly 1", won)
	}
	if lost != racers-1 {
		t.Fatalf("claims that lost = %d, want %d", lost, racers-1)
	}
}

func TestClaim_ReportsTheBusyJobAndReleases(t *testing.T) {
	app := newApp(t)
	first := New("install", "acme", "@tinycld/acme")
	if _, ok := Claim(app, first); !ok {
		t.Fatal("first claim must win against an idle interlock")
	}
	if !Running(app) {
		t.Fatal("Running must be true while a job holds the interlock")
	}

	busy, ok := Claim(app, New("uninstall", "globex", ""))
	if ok {
		t.Fatal("second claim must lose")
	}
	if busy != first {
		t.Fatalf("busy job = %+v, want the first one", busy)
	}
	if info := busy.Info(); info["action"] != "install" || info["slug"] != "acme" {
		t.Fatalf("Info = %v, want the running job's action and slug", info)
	}

	Release(first)
	if Running(app) {
		t.Fatal("Running must be false once the holder releases")
	}
	if _, ok := Claim(app, New("install", "third", "")); !ok {
		t.Fatal("a claim after release must win")
	}
	Release(Current(app))
}

// Release compares before clearing, so a late unwind cannot evict whoever holds
// the interlock now.
func TestRelease_DoesNotEvictADifferentHolder(t *testing.T) {
	app := newApp(t)
	stale := New("install", "stale", "")
	holder := New("install", "holder", "")
	if _, ok := Claim(app, holder); !ok {
		t.Fatal("claim must win")
	}
	t.Cleanup(func() { Release(holder) })

	Release(stale)

	if Current(app) != holder {
		t.Fatal("releasing a job that does not hold the interlock must not clear it")
	}
}

func TestRecordProgress_UpdatesStateAndFansOut(t *testing.T) {
	job := New("install", "acme", "")
	ch := job.Subscribe(4)

	line := job.RecordProgress("build", 40, "compiling")
	if line != "[40%] build: compiling" {
		t.Fatalf("recorded line = %q", line)
	}
	if job.Progress != 40 || job.Step != "build" {
		t.Fatalf("job = %d%% %q, want 40%% build", job.Progress, job.Step)
	}

	evt := <-ch
	data, ok := evt.Data.(ProgressData)
	if evt.Event != "progress" || !ok || data.Message != "compiling" {
		t.Fatalf("event = %+v", evt)
	}
	if got := job.Snapshot(); len(got) != 1 || got[0] != line {
		t.Fatalf("snapshot = %v", got)
	}
}

func TestRecordStepProgress_SendsStepProgressAndKeepsLineFormat(t *testing.T) {
	job := New("install", "acme", "")
	ch := job.Subscribe(4)

	line := job.RecordStepProgress("Packaging client UI", 65, 40, "40.0% (800/2000)")
	if line != "[65%] Packaging client UI: 40.0% (800/2000)" {
		t.Fatalf("recorded line = %q", line)
	}

	data, ok := (<-ch).Data.(ProgressData)
	if !ok || data.StepProgress == nil || *data.StepProgress != 40 {
		t.Fatalf("event data = %+v", data)
	}
}

func TestRecordProgress_OmitsStepProgress(t *testing.T) {
	job := New("install", "acme", "")
	ch := job.Subscribe(4)
	job.RecordProgress("build", 40, "compiling")
	raw, err := json.Marshal((<-ch).Data)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "stepProgress") {
		t.Fatalf("plain progress must not carry stepProgress: %s", raw)
	}
}

// A listener that stopped reading must not stall the install.
func TestRecordProgress_DropsRatherThanBlocks(t *testing.T) {
	job := New("install", "acme", "")
	job.Subscribe(1) // never drained

	done := make(chan struct{})
	go func() {
		for i := 0; i < 50; i++ {
			job.RecordProgress("build", i, "step")
		}
		close(done)
	}()

	<-done // a blocking fanout would hang here rather than finish
	if len(job.Snapshot()) != 50 {
		t.Fatalf("recorded %d lines, want 50", len(job.Snapshot()))
	}
}

func TestUnsubscribe_StopsDelivery(t *testing.T) {
	job := New("install", "acme", "")
	ch := job.Subscribe(4)
	job.Unsubscribe(ch)

	job.RecordProgress("build", 10, "after unsubscribe")

	select {
	case evt := <-ch:
		t.Fatalf("unsubscribed listener still received %+v", evt)
	default:
	}
}

// A process that asked to be replaced keeps serving until it is stopped. No
// job may start in that time: it would work on data and a build that the
// next process already owns.
func TestHoldForReplacement_RefusesEveryLaterClaim(t *testing.T) {
	app := newApp(t)

	restarting := New("install", "acme", "")
	if _, ok := Claim(app, restarting); !ok {
		t.Fatal("claim on an idle interlock lost")
	}
	HoldForReplacement(app)
	Release(restarting)

	busy, ok := Claim(app, New("backup", "", ""))
	if ok || busy != restarting {
		t.Fatalf("Claim after HoldForReplacement = %v %v, want the held job and false", busy, ok)
	}
	if !Running(app) {
		t.Fatal("Running(app) false while held")
	}
}

func TestHoldForReplacement_WithNoJobStillRefuses(t *testing.T) {
	app := newApp(t)

	HoldForReplacement(app)
	busy, ok := Claim(app, New("backup", "", ""))
	if ok || busy == nil {
		t.Fatalf("Claim = %v %v, want a busy job and false", busy, ok)
	}
}

func newApp(t *testing.T) core.App {
	t.Helper()
	return core.NewBaseApp(core.BaseAppConfig{DataDir: t.TempDir()})
}

// Two apps in one process each have their own interlock: a job on app A
// must not make app B busy, and A's hold for replacement must not refuse B.
func TestInterlockIsPerApp(t *testing.T) {
	a, b := newApp(t), newApp(t)

	ja := New("install", "acme", "")
	if _, ok := Claim(a, ja); !ok {
		t.Fatal("claim on a's idle interlock lost")
	}
	if Running(b) || Current(b) != nil {
		t.Fatal("a's job holds b's interlock")
	}
	jb := New("install", "globex", "")
	if _, ok := Claim(b, jb); !ok {
		t.Fatal("b could not claim while only a holds its own interlock")
	}
	if Current(a) != ja || Current(b) != jb {
		t.Fatalf("Current(a)=%v Current(b)=%v, want each app's own job", Current(a), Current(b))
	}

	Release(ja)
	if Running(a) {
		t.Fatal("releasing a's job left a busy")
	}
	if Current(b) != jb {
		t.Fatal("releasing a's job cleared b's interlock")
	}

	HoldForReplacement(a)
	if _, ok := Claim(a, New("backup", "", "")); ok {
		t.Fatal("a accepted a job after it asked to be replaced")
	}
	Release(jb)
	if _, ok := Claim(b, New("backup", "", "")); !ok {
		t.Fatal("a's hold for replacement refused b's job")
	}
}

// Several apps in one process can start an operation in the same
// millisecond; the progress savers are keyed by job id, so ids must not
// collide.
func TestNew_IDsAreUniqueWithinOneMillisecond(t *testing.T) {
	seen := map[string]bool{}
	for range 1000 {
		id := New("install", "", "").ID
		if seen[id] {
			t.Fatalf("duplicate job id %q", id)
		}
		seen[id] = true
	}
}
