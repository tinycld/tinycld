// tinycld/core/server/automation/runs.go
package automation

import (
	"context"
	"encoding/json"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/background"
	"tinycld.org/core/notify"
	"tinycld.org/core/readonly"
)

const (
	keepRunsPerRule  = 200
	autoDisableAfter = 20
)

// jobsPkg names the engine's job runner and its logger.
const jobsPkg = "automation"

const disabledNoticeDroppedMsg = "rule disabled notification dropped: the server stayed read-only past the wait"

// notifyUser is an indirection so tests can intercept the auto-disable
// notification. ctx ends its pushes. DeliverToUserContext logs its own
// failure, so the error is not needed here.
var notifyUser = func(ctx context.Context, app core.App, params notify.NotifyParams) {
	_ = notify.DeliverToUserContext(ctx, app, params)
}

// deliverNotification is the reporting variant, for core:notify — an action
// whose run result must reflect whether the notification actually landed.
// ctx ends its pushes.
var deliverNotification = notify.DeliverToUserContext

// appIsLive reports whether app still has a usable DB connection pool. The
// engine's worker, its cron callbacks and core:notify check it before they
// touch app, which can be torn down under them.
func appIsLive(app core.App) bool {
	return app != nil && app.ConcurrentDB() != nil
}

type ActionResult struct {
	Ref     string `json:"ref"`
	Status  string `json:"status"`
	Message string `json:"message,omitempty"`
}

type RunOutcome struct {
	Matched  bool
	Results  []ActionResult
	Err      string
	Duration time.Duration
	// Fields holds the run's dynamic values ("fields.<key>"), from the
	// trigger's fields resolver, for run observers. They are not written to
	// the run row: a web form's answers live on the submission, which
	// retention and Delete remove, and a copy here would outlive both.
	Fields map[string]any
}

func triggerSummary(record *core.Record, trigger TriggerDef) map[string]any {
	if record == nil {
		return nil
	}
	out := map[string]any{}
	for key := range exposedFields(record, trigger) {
		out[key] = normalize(record.Get(key))
	}
	return out
}

// WriteRun logs one engine run — matched or not: "why didn't it fire" is
// debugged from non-match rows. Failures to log are reported to the app
// logger, never propagated: the run already happened.
func WriteRun(app core.App, rule *core.Record, record *core.Record, trigger TriggerDef, outcome RunOutcome) {
	col, err := app.FindCollectionByNameOrId("rule_runs")
	if err != nil {
		// Warn, not error: WriteRun is called for every rule evaluation, so a
		// missing collection would otherwise page on every record write.
		log.Warn("rule_runs collection missing", "err", err)
		return
	}
	run := core.NewRecord(col)
	run.Set("rule", rule.Id)
	run.Set("fired_at", time.Now().UTC().Format("2006-01-02 15:04:05.000Z"))
	run.Set("matched", outcome.Matched)
	run.Set("trigger_summary", triggerSummary(record, trigger))
	if record != nil {
		run.Set("record_id", record.Id)
		run.Set("collection", record.Collection().Name)
	}
	if len(outcome.Results) > 0 {
		b, _ := json.Marshal(outcome.Results)
		run.Set("results", json.RawMessage(b))
	}
	run.Set("error", outcome.Err)
	run.Set("duration_ms", outcome.Duration.Milliseconds())
	if err := app.Save(run); err != nil {
		log.Warn("write rule_run failed", "ruleID", rule.Id, "err", err)
		return
	}
	pruneRuns(app, rule.Id)
}

func pruneRuns(app core.App, ruleID string) {
	for {
		extra, err := app.FindRecordsByFilter(
			"rule_runs", "rule = {:id}", "-fired_at", 50, keepRunsPerRule,
			map[string]any{"id": ruleID},
		)
		if err != nil || len(extra) == 0 {
			return
		}
		for _, r := range extra {
			if err := app.Delete(r); err != nil {
				// Warn, not error: losing a retention pass costs disk, not correctness,
				// and it runs after every rule evaluation.
				log.Warn("prune rule_run failed", "ruleID", ruleID, "err", err)
				return
			}
		}
		if len(extra) < 50 {
			return
		}
	}
}

// recordRunResult keeps the rule's failure streak and disables a rule that
// fully failed autoDisableAfter times in a row. The streak is in memory, on
// the app (runState): a restart resets it, and rule_runs is the durable
// record. Good enough to stop a hot broken rule.
func recordRunResult(app core.App, rule *core.Record, fullyFailed bool) {
	streaks := &runStateFor(app).failureStreaks
	if !fullyFailed {
		streaks.Delete(rule.Id)
		return
	}
	n := 1
	if v, ok := streaks.Load(rule.Id); ok {
		n = v.(int) + 1
	}
	streaks.Store(rule.Id, n)
	if n < autoDisableAfter {
		return
	}
	streaks.Delete(rule.Id)
	rule.Set("enabled", false)
	markEngineWrite(app, rule.Id, rule.Id, 0)
	if err := app.Save(rule); err != nil {
		log.Error("auto-disable failed", "ruleID", rule.Id, "err", err)
		return
	}
	params := notify.NotifyParams{
		UserID:  rule.GetString("owner"),
		Type:    "automation_disabled",
		Package: "core",
		Title:   "Automation rule disabled",
		Body:    "\"" + rule.GetString("name") + "\" failed repeatedly and was turned off.",
		URL:     "/",
	}
	ruleID := rule.Id
	// Off the worker: a push can stall, and the next event must not wait for
	// it. The job runner holds the app's terminate until the notice ends, so
	// it never writes to a closed database.
	background.For(app, jobsPkg).Run("rule disabled notification", func(jobCtx context.Context) {
		ctx, cancel := context.WithTimeout(jobCtx, readonly.TailWait)
		defer cancel()
		notifyRuleDisabledWhenWritable(ctx, app, ruleID, params)
	})
}

// notifyRuleDisabledWhenWritable writes the notice of a rule already
// disabled, possibly just before the server went read-only; the row then
// waits for the mode to end, bounded by ctx (TailWait, or the app's
// terminate).
func notifyRuleDisabledWhenWritable(ctx context.Context, app core.App, ruleID string, params notify.NotifyParams) {
	err := readonly.WhenWritable(ctx, app, func() error {
		notifyUser(ctx, app, params)
		return nil
	})
	if err != nil {
		log.Warn(disabledNoticeDroppedMsg, "ruleID", ruleID, "err", err)
	}
}
