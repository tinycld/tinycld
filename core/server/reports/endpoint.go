package reports

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/inflector"
	validation "github.com/pocketbase/ozzo-validation/v4"

	"tinycld.org/core/logging"
)

var log = logging.ForPackage("reports")

// maxRunBody bounds a run request: a spec, its params and options.
const maxRunBody = 1 << 20

// sortedKeys lists the keys of a refused-source map in a stable order, so
// the log and the validate command name the sources the same way each run.
func sortedKeys(refused map[string]string) []string {
	return slices.Sorted(maps.Keys(refused))
}

// Register binds the report engine. When the server starts (after
// migrations) it checks every registered source and logs each one it
// refuses, so a broken source never reaches a user; then it ships the
// packages' reports (ReconcileShipped) and marks every saved report that
// cannot run (checkSavedAtStart). It serves POST /api/reports/run to
// signed-in users: a draft spec, or a saved report the caller can view;
// POST /api/reports/param-options, the options of a choice param read from a
// source (ReadParamOptions), for the same draft or saved report; and
// GET /api/reports/sources, the catalog the builder offers (Catalog); and
// POST /api/reports/export, a saved report as a file (handleExport);
// POST /api/reports/email, that file sent as an email (handleEmail); and
// GET /api/reports/email-status, whether the server can send one.
// Saved reports and their shares are bound by RegisterSharing.
//
// The run and param-options endpoints are read endpoints by POST because a
// draft spec does not fit in a URL. They read only rows the caller's list
// rules allow and write nothing. An OAuth bearer token with the reports scope
// can call the run and the export endpoints, and no other, for a saved report
// only (refuseTokenDraft): a report reads across every package's collections
// and a token's scopes cover only some, so the two handlers refuse a run that
// read a collection the token cannot read (refuseTokenReads). The builder's
// endpoints and the email endpoints have no scope and stay session-only by
// default-deny.
func Register(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if err := CheckSources(e.App); err != nil {
			refused := Refused(e.App)
			for _, key := range sortedKeys(refused) {
				log.Error("report source refused", "source", key, "reason", refused[key])
			}
		}
		if err := ReconcileShipped(e.App); err != nil {
			log.Error("shipped reports not reconciled", "err", err)
		}
		checkSavedAtStart(e.App)
		e.Router.POST("/api/reports/run", handleRun).
			Bind(apis.RequireAuth("users"), apis.BodyLimit(maxRunBody))
		e.Router.POST("/api/reports/param-options", handleParamOptions).
			Bind(apis.RequireAuth("users"), apis.BodyLimit(maxRunBody))
		e.Router.GET("/api/reports/sources", handleSources).
			Bind(apis.RequireAuth("users"))
		e.Router.POST("/api/reports/export", handleExport).
			Bind(apis.RequireAuth("users"), apis.BodyLimit(maxRunBody))
		e.Router.POST("/api/reports/email", handleEmail).
			Bind(apis.RequireAuth("users"), apis.BodyLimit(maxRunBody))
		e.Router.GET("/api/reports/email-status", handleEmailStatus).
			Bind(apis.RequireAuth("users"))
		return e.Next()
	})
}

// checkSavedAtStart refreshes every saved report's broken mark when the
// server starts, after the sources are checked: a package install or
// upgrade restarts the server, and that is when a source, link or field can
// disappear. In dev it also logs each broken report with its owner; in
// production one line says how many and names the command that lists them.
func checkSavedAtStart(app core.App) {
	res, err := CheckSaved(app)
	if err != nil {
		log.Error("saved reports not checked", "err", err)
		return
	}
	logBrokenAtStart(res, app.IsDev())
}

func logBrokenAtStart(res *CheckResult, dev bool) {
	if len(res.Broken) == 0 {
		return
	}
	if !dev {
		log.Info("saved reports are broken; run `tinycld reports validate` to list them", "broken", len(res.Broken), "checked", res.Checked)
		return
	}
	for _, b := range res.Broken {
		log.Warn("saved report is broken", "report", b.ID, "title", b.Title, "owner", ownerLabel(b.Owner), "problems", b.Broken.Problems)
	}
}

// runBody is one report run: a draft spec, or the id of a saved report the
// caller can view. Never SQL.
type runBody struct {
	Spec     json.RawMessage            `json:"spec"`
	ReportID string                     `json:"reportId"`
	Params   map[string]json.RawMessage `json:"params"`
	Options  Options                    `json:"options"`
}

func handleRun(re *core.RequestEvent) error {
	var body runBody
	if err := decodeStrict(re, &body, "a report run"); err != nil {
		return err
	}
	if err := refuseTokenDraft(re, body.Spec); err != nil {
		return err
	}
	raw, rec, err := requestSource(re, body.Spec, body.ReportID)
	if err != nil {
		return err
	}
	live := rec != nil && shippedLive(rec)
	spec, loaded, err := Load(raw)
	if err != nil {
		return runError(re, err)
	}
	res, err := Run(re.Request.Context(), re.App, Request{
		Spec: spec, Loaded: loaded, Params: body.Params, Options: body.Options,
		Auth: re.Auth, Headers: ruleHeaders(re.Request.Header), Query: ruleQuery(re.Request.URL.Query()), Live: live,
	})
	// Before every answer that says something of the rows, an error too.
	if res != nil {
		if refused := refuseTokenReads(re, spec, res); refused != nil {
			return refused
		}
	}
	if err != nil {
		return runError(re, err)
	}
	if rec != nil {
		topics, err := withSavedTopics(res.Topics, rec.Id, re.Auth.Id)
		if err != nil {
			log.ErrorContext(re.Request.Context(), "saved report run: topics failed", "reportId", rec.Id, "err", err)
			return re.InternalServerError("The report could not run.", nil)
		}
		res.Topics = topics
	}
	return re.JSON(http.StatusOK, res)
}

// decodeStrict reads one JSON object with no unknown field and nothing after
// it, answering 400 naming what the request should have been.
func decodeStrict(re *core.RequestEvent, into any, what string) error {
	dec := json.NewDecoder(re.Request.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		return re.BadRequestError("The request is not "+what+": "+err.Error(), nil)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return re.BadRequestError("The request is not "+what+": it has data after the first object.", nil)
	}
	return nil
}

// requestSpec returns only the spec bytes. The param-options endpoint reads a
// posted spec or a saved report too, but needs only the spec bytes, not the
// record or whether the run is live, so it takes this instead of requestSource.
func requestSpec(re *core.RequestEvent, spec json.RawMessage, reportID string) ([]byte, error) {
	raw, _, err := requestSource(re, spec, reportID)
	return raw, err
}

// requestSource reads the spec of a run request: a posted draft, or a saved
// report the caller can view. It refuses both or neither, so a request never
// runs a spec the caller did not mean. It returns the saved record, nil for a
// draft. handleRun reads the shipped state and the saved topics from it, so
// only a saved report stays live over a NotLive source (a package ships it as
// Live and it still holds the shipped spec); the builder's preview of such a
// report, a posted draft, runs manually.
func requestSource(re *core.RequestEvent, spec json.RawMessage, reportID string) ([]byte, *core.Record, error) {
	switch {
	case reportID != "" && spec != nil:
		return nil, nil, re.BadRequestError("The request has a spec or a reportId, not both.", nil)
	case reportID != "":
		rec, err := viewableReport(re, reportID)
		if err != nil {
			return nil, nil, err
		}
		return specBytes(rec), rec, nil
	case spec == nil:
		return nil, nil, re.BadRequestError("The request has no spec and no reportId.", nil)
	}
	return []byte(spec), nil, nil
}

const noAccess = "You cannot view this report."

// viewableReport reads a saved report record for the caller, through the
// reports view rule as PocketBase's view API applies it. A report that does
// not exist answers as one the caller cannot view, so an id tells nobody
// whether a report exists. Any other failure, such as a database error or a
// rule that cannot be built, is a server fault: it is logged and answered
// 500, never as a refusal.
func viewableReport(re *core.RequestEvent, id string) (*core.Record, error) {
	ctx := re.Request.Context()
	col, err := re.App.FindCachedCollectionByNameOrId(reportsCollection)
	if err != nil {
		log.ErrorContext(ctx, "saved report run: collection lookup failed", "err", err)
		return nil, re.InternalServerError("The report could not run.", nil)
	}
	rec, err := re.App.FindRecordById(col, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, re.ForbiddenError(noAccess, fieldError("reportId", "no_access", noAccess))
	}
	if err != nil {
		log.ErrorContext(ctx, "saved report run: report lookup failed", "reportId", id, "err", err)
		return nil, re.InternalServerError("The report could not run.", nil)
	}
	ok, err := re.App.CanAccessRecord(rec, listRequestInfo(re.Auth, ruleHeaders(re.Request.Header), ruleQuery(re.Request.URL.Query())), col.ViewRule)
	if err != nil {
		log.ErrorContext(ctx, "saved report run: view rule failed", "reportId", id, "err", err)
		return nil, re.InternalServerError("The report could not run.", nil)
	}
	if !ok {
		return nil, re.ForbiddenError(noAccess, fieldError("reportId", "no_access", noAccess))
	}
	return rec, nil
}

// withSavedTopics adds the record-level realtime topics of one saved report
// and one reader to a run's topics: the report row (its view rule), and this
// report's share rows of this reader (the shares list rule with a filter).
// They are the only rows the reader's access and the run's spec read, so the
// open report runs again when the report is edited, unpublished or deleted,
// or when the reader's own share (direct or derived from a group) is added,
// changed or removed, and never for another report's or another user's
// writes. The filter cannot name @request.auth.id: PocketBase refuses a
// client filter that reads @request, so it names the reader's id.
func withSavedTopics(topics []string, reportID, readerID string) ([]string, error) {
	share, err := readerSharesTopic(reportID, readerID)
	if err != nil {
		return nil, err
	}
	topics = append(topics, reportsCollection+"/"+reportID, share)
	slices.Sort(topics)
	return topics, nil
}

// recordID is the shape of a PocketBase record id field's default pattern.
// Both ids come from records (the report viewableReport found, the signed-in
// user), never from the request; the check keeps any other text out of the
// filter all the same.
var recordID = regexp.MustCompile(`^[a-z0-9]+$`)

// readerSharesTopic is the shares topic of one report and one reader:
// "report_shares/*?options=" and the query-escaped options JSON whose filter
// names both ids.
func readerSharesTopic(reportID, readerID string) (string, error) {
	if !recordID.MatchString(reportID) || !recordID.MatchString(readerID) {
		return "", fmt.Errorf("saved topics need record ids, got report %q and reader %q", reportID, readerID)
	}
	filter := "report = '" + reportID + "' && user = '" + readerID + "'"
	var options strings.Builder
	enc := json.NewEncoder(&options)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(map[string]map[string]string{"query": {"filter": filter}}); err != nil {
		return "", err
	}
	return sharesCollection + "/*?options=" + url.QueryEscape(strings.TrimSuffix(options.String(), "\n")), nil
}

// ruleHeaders are the headers as a rule's @request.headers reads them:
// the first value of each, its name in snake case ("X-Token" is x_token).
// They are built here, not by re.RequestInfo, which would read the body the
// handler has already decoded. A POST carries content_type and
// content_length headers that a list GET usually lacks, so a rule that reads
// those two can answer differently here than in a list.
func ruleHeaders(h http.Header) map[string]string {
	out := make(map[string]string, len(h))
	for k, v := range h {
		if len(v) > 0 {
			out[inflector.Snakecase(k)] = v[0]
		}
	}
	return out
}

// ruleQuery is the request's query string as rules see it: the first value of
// each key, the key as sent.
func ruleQuery(v url.Values) map[string]string {
	out := make(map[string]string, len(v))
	for k, vals := range v {
		if len(vals) > 0 {
			out[k] = vals[0]
		}
	}
	return out
}

// statusClientClosed answers a run whose client went away: nobody reads it,
// and it is not a server error.
const statusClientClosed = 499

// specStatus is how a refused spec is answered, by a run and by a save: 422
// when it names something that does not exist, else 400.
func specStatus(err *SpecError) (int, string) {
	if err.Status == http.StatusUnprocessableEntity {
		return http.StatusUnprocessableEntity, "The report names something that does not exist."
	}
	return http.StatusBadRequest, "The report is not valid."
}

// runError answers a failed run: 400 with each invalid part of the spec,
// 422 naming each unknown source, link, field or column (and an amount too
// large to total), 408 at the time limit, 499 when the client went away, and
// a source's refusal of the reader with its own status and message. Any
// other error is logged and answered with a fixed message, so SQL text
// never reaches the client.
func runError(re *core.RequestEvent, err error) error {
	var specErr *SpecError
	var refused *AdmitError
	switch {
	case errors.As(err, &specErr):
		status, message := specStatus(specErr)
		return re.Error(status, message, specErr.Problems)
	case errors.As(err, &refused):
		return apis.NewApiError(refused.Status, refused.Message, nil)
	case errors.Is(err, ErrTimeout):
		return re.Error(http.StatusRequestTimeout, "The report took too long to run.", nil)
	case errors.Is(err, ErrAmountTooLarge):
		return re.Error(http.StatusUnprocessableEntity, "An amount is too large to total.", map[string]validation.Error{
			"spec": validation.NewError("amount_too_large", "An amount in the report is too large to total."),
		})
	case errors.Is(err, ErrNoReader):
		return re.ForbiddenError("A report runs as a signed-in user.", nil)
	case errors.Is(err, context.Canceled) || re.Request.Context().Err() != nil:
		// The driver does not always wrap the cancel, so the request's own
		// context says whether the client left.
		log.DebugContext(re.Request.Context(), "report run canceled: the client went away", "err", err)
		return re.Error(statusClientClosed, "The request was canceled.", nil)
	}
	log.ErrorContext(re.Request.Context(), "report run failed", "err", err)
	return re.InternalServerError("The report could not run.", nil)
}
