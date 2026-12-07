package caldav

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-ical"
	"github.com/emersion/go-webdav"
	"github.com/emersion/go-webdav/caldav"
	"github.com/google/uuid"

	"tinycld.org/core/davcond"
	"tinycld.org/core/logging"
	"tinycld.org/core/pkgaccess"
)

var log = logging.ForPackage("caldav")

// requirePkgWrite refuses the write when the caller's org_pkg_access level
// for this source's package is not full. CalDAV bypasses the REST layer
// (where core's request-hook guard lives), so a readonly user's calendar
// client could otherwise still create, edit, and delete events. Reads are
// untouched: readonly means read.
func (b *Backend) requirePkgWrite(user *core.Record) error {
	if err := pkgaccess.WriteError(b.app, user, b.src.Slug); err != nil {
		return webdav.NewHTTPError(http.StatusForbidden, err)
	}
	return nil
}

// Backend implements go-webdav's caldav.Backend against a PocketBase app,
// driven by one Source.
type Backend struct {
	app core.App
	src Source
	ts  TSHooks
}

// NewBackend builds a Backend for one source.
func NewBackend(app core.App, src Source) *Backend {
	return &Backend{app: app, src: src}
}

type contextKey string

// userKey carries the authenticated user resolved once per request by the
// router glue, so backend methods never re-verify credentials per call.
const userKey contextKey = "caldavUser"

// errNotFound is what every missing resource, and every resource the caller
// may not read, resolves to.
//
// Returning it (rather than a permission error) is deliberate: a 403 on another
// user's calendar path confirms that path exists, so an unauthorized probe could
// enumerate calendars. Answering 404 for both is what makes the masking hold.
//
// It is wrapped in a go-webdav HTTPError so the handler actually SENDS 404 — a
// plain error becomes a 500, which leaks nothing but misreports a routine miss
// as a server fault (and buries real faults in the same bucket). errors.Is still
// matches, so IsNotFound and the hook filter keep working.
var errNotFoundCause = errors.New("not found")

var errNotFound = webdav.NewHTTPError(http.StatusNotFound, errNotFoundCause)

// errDenied is a refused write on a resource the caller can already see.
//
// 403 discloses nothing there: the caller has read the calendar or event. It
// must be an HTTPError, as a plain error becomes a 500 and a client then
// retries a write that will never pass. A refusal on a resource the caller
// cannot see stays errNotFound.
var errDeniedCause = errors.New("forbidden")

var errDenied = webdav.NewHTTPError(http.StatusForbidden, errDeniedCause)

// ---------------------------------------------------------------------------
// Authorization
//
// CalDAV does not go through PocketBase's REST layer, so no rule is applied for
// us — but reimplementing membership and role checks in Go would mean two
// definitions of the same permission, free to drift. Instead we ask the rule
// engine the same question the REST API would, with the DAV request's
// authenticated user.
//
// This is also what makes the package safe to run inside an org's own process
// on a managed deployment. A rule is a string and travels in the schema; a Go
// closure cannot cross a process boundary. Were authorization a Source
// callback, such a process (which links no feature package) would serve every
// calendar with no per-record checks at all.
//
// The event rules already encode the viewer/editor distinction the old
// per-feature code enforced by hand, so CanAccessRecord subsumes both the
// membership check and the "viewers may not write" check.
// ---------------------------------------------------------------------------

type ruleKind int

const (
	ruleList ruleKind = iota
	ruleView
	ruleCreate
	ruleUpdate
	ruleDelete
)

// ruleFor returns the collection's rule for the given operation. A nil *string
// means "superusers only" and an empty string means "public" — CanAccessRecord
// gives both their PocketBase meaning, so they are passed through untouched.
func ruleFor(collection *core.Collection, kind ruleKind) *string {
	switch kind {
	case ruleList:
		return collection.ListRule
	case ruleView:
		return collection.ViewRule
	case ruleCreate:
		return collection.CreateRule
	case ruleUpdate:
		return collection.UpdateRule
	case ruleDelete:
		return collection.DeleteRule
	}
	return nil
}

// saveUpdate saves a changed record only if the collection's update rule
// admits the caller both before and after the change.
//
// Before: the stored row, which is what the REST API judges. After: the row as
// changed, like core/carddav's saveAuthorized, so a rule on the new values
// (say, a field a writer may not set) is not judged against the old ones.
// CanAccessRecord reads the row from the database, so the after-check must run
// on the transaction that saved it; a refusal rolls the save back.
//
// Run it inside a transaction: txApp must be that transaction's app.
func (b *Backend) saveUpdate(txApp core.App, user *core.Record, record *core.Record) error {
	if err := b.checkRule(txApp, user, record, ruleUpdate); err != nil {
		return err
	}
	if err := txApp.Save(record); err != nil {
		return err
	}
	return b.checkRule(txApp, user, record, ruleUpdate)
}

// canWriteEvents reports whether user may add events to the calendar, which
// is what a client needs to know to offer editing (Calendar.ReadOnly).
//
// The event collection's create rule decides, the same rule a PUT is judged
// by, evaluated as a dry run on an unsaved event (createRuleAdmits): nothing
// is written and no hook fires, on every listing. A read-only package grant
// answers no before that.
func (b *Backend) canWriteEvents(user *core.Record, calendar *core.Record) bool {
	if b.requirePkgWrite(user) != nil {
		return false
	}
	collection, err := b.app.FindCollectionByNameOrId(b.src.EventCollection)
	if err != nil {
		return false
	}
	candidate := core.NewRecord(collection)
	candidate.Set(b.src.Event.Calendar, calendar.Id)
	if b.src.Event.Owner != "" {
		candidate.Set(b.src.Event.Owner, user.Id)
	}
	for field, value := range b.src.Event.Defaults {
		candidate.Set(field, value)
	}
	ok, err := createRuleAdmits(b.app, user, candidate)
	if err != nil {
		// An unevaluable rule must not report write access.
		log.Info("create rule dry run failed", "slug", b.src.Slug, "calendar", calendar.Id, "err", err)
		return false
	}
	return ok
}

// checkRule evaluates a write rule on txApp and returns errDenied when it
// refuses. Callers have already shown the caller can read the record, so a
// refusal discloses nothing.
func (b *Backend) checkRule(txApp core.App, user *core.Record, record *core.Record, kind ruleKind) error {
	info := &core.RequestInfo{
		Auth:    user,
		Method:  http.MethodPatch,
		Context: core.RequestInfoContextDefault,
	}
	ok, err := txApp.CanAccessRecord(record, info, ruleFor(record.Collection(), kind))
	if err != nil {
		// An unevaluable rule must not fail open.
		log.Warn("write rule evaluation failed",
			"slug", b.src.Slug, "recordID", record.Id, "err", err)
		return errDenied
	}
	if !ok {
		return errDenied
	}
	return nil
}

// authorize evaluates the record's own collection rule for this user. An
// unevaluable rule must not fail open.
func (b *Backend) authorize(user *core.Record, record *core.Record, kind ruleKind) error {
	if record == nil {
		return errNotFound
	}

	info := &core.RequestInfo{
		Auth:    user,
		Method:  "GET",
		Context: core.RequestInfoContextDefault,
	}

	ok, err := b.app.CanAccessRecord(record, info, ruleFor(record.Collection(), kind))
	if err != nil {
		// ruleList runs once per record inside ListCalendars/ListCalendarObjects'
		// listing loops, so a single broken ListRule would otherwise emit one
		// Sentry event per record on every PROPFIND — and DAV clients poll on a
		// timer, turning one admin typo into sustained paging. The other kinds
		// (view/create/update/delete) are each at most one per request, so they
		// stay at warn.
		if kind == ruleList {
			log.Info("access rule evaluation failed",
				"slug", b.src.Slug, "recordID", record.Id, "err", err)
		} else {
			log.Warn("access rule evaluation failed",
				"slug", b.src.Slug, "recordID", record.Id, "err", err)
		}
		return errNotFound
	}
	if !ok {
		return errNotFound
	}
	return nil
}

// ---------------------------------------------------------------------------
// caldav.Backend
// ---------------------------------------------------------------------------

func (b *Backend) CurrentUserPrincipal(ctx context.Context) (string, error) {
	if _, err := b.userFromContext(ctx); err != nil {
		return "", err
	}
	return b.src.Prefix + "/u/", nil
}

func (b *Backend) CalendarHomeSetPath(ctx context.Context) (string, error) {
	if _, err := b.userFromContext(ctx); err != nil {
		return "", err
	}
	return b.src.Prefix + "/u/cal/", nil
}

// ListCalendars returns every calendar the user may list, per the calendar
// collection's ListRule.
func (b *Backend) ListCalendars(ctx context.Context) ([]caldav.Calendar, error) {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return nil, err
	}

	records, err := b.app.FindRecordsByFilter(b.src.CalendarCollection, "1=1", "", 0, 0, nil)
	if err != nil {
		return nil, err
	}

	colors := b.memberColors(user)
	calendars := make([]caldav.Calendar, 0, len(records))
	for _, record := range records {
		if b.authorize(user, record, ruleList) != nil {
			continue
		}
		cal := b.toCalendar(record, colors[record.Id])
		cal.ReadOnly = !b.canWriteEvents(user, record)
		calendars = append(calendars, cal)
	}
	if b.src.Invitations != nil {
		calendars = append(calendars, b.invitationsCalendar())
	}
	return calendars, nil
}

func (b *Backend) GetCalendar(ctx context.Context, path string) (*caldav.Calendar, error) {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return nil, err
	}
	if b.isInvitationsPath(path) {
		cal := b.invitationsCalendar()
		return &cal, nil
	}

	record, err := b.calendarByPath(user, path, ruleView)
	if err != nil {
		return nil, err
	}

	cal := b.toCalendar(record, b.memberColors(user)[record.Id])
	cal.ReadOnly = !b.canWriteEvents(user, record)
	return &cal, nil
}

// UpdateCalendar applies a PROPPATCH to a calendar, implementing the library's
// optional caldav.CalendarUpdater.
//
// The name goes to the calendar row, judged by that collection's update rule
// on the changed row; for calendar that is owner-only, so a viewer renaming a
// shared calendar is refused exactly as over REST. A per-member colour
// (CalendarMap.MemberColor) goes to the caller's own membership row and needs
// only read access to the calendar: it changes nobody else's view.
//
// All of it is written in one transaction. The library reports one status for
// every property in the request, so a refused rename must not keep the colour
// written beside it.
func (b *Backend) UpdateCalendar(ctx context.Context, path string, update caldav.CalendarUpdate) error {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return err
	}
	if err := b.requirePkgWrite(user); err != nil {
		return err
	}
	if b.isInvitationsPath(path) {
		return errDenied
	}

	record, err := b.calendarByPath(user, path, ruleView)
	if err != nil {
		return err
	}

	memberColor := b.src.Calendar.MemberColor
	if update.Name != nil && b.src.Calendar.Name == "" {
		return errDenied
	}
	color := ""
	if update.Color != nil {
		if memberColor == nil && b.src.Calendar.Color == "" {
			return errDenied
		}
		if color, err = normalizeHexColor(*update.Color); err != nil {
			return err
		}
	}

	writesCalendarRow := update.Name != nil || (update.Color != nil && memberColor == nil)

	return b.app.RunInTransaction(func(txApp core.App) error {
		if writesCalendarRow {
			if update.Name != nil {
				record.Set(b.src.Calendar.Name, *update.Name)
			}
			if update.Color != nil && memberColor == nil {
				record.Set(b.src.Calendar.Color, color)
			}
			if err := b.saveUpdate(txApp, user, record); err != nil {
				return err
			}
		}
		if update.Color != nil && memberColor != nil {
			return b.setMemberColor(txApp, user, record.Id, color)
		}
		return nil
	})
}

// setMemberColor writes the caller's own colour on their membership row.
//
// It bypasses the membership collection's update rule on purpose: that rule
// is owner-only so a member cannot rewrite their own role, and a rule cannot
// allow just one field. This write sets only the colour, on the caller's own
// row, so it cannot raise anyone's access.
func (b *Backend) setMemberColor(txApp core.App, user *core.Record, calendarID, color string) error {
	m := b.src.Calendar.MemberColor
	// Field names come from the Source (config), never from the request;
	// the values are bound.
	rows, err := txApp.FindRecordsByFilter(
		m.Collection,
		m.Calendar+" = {:calId} && "+m.User+" = {:userId}",
		"", 1, 0,
		map[string]any{"calId": calendarID, "userId": user.Id},
	)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		// A rule granted access without a membership: there is nowhere to
		// keep a personal colour.
		return errDenied
	}
	rows[0].Set(m.Color, color)
	return txApp.Save(rows[0])
}

// memberColors maps calendar id to the user's own colour for it. Empty when
// the Source has no per-member colour.
func (b *Backend) memberColors(user *core.Record) map[string]string {
	m := b.src.Calendar.MemberColor
	if m == nil {
		return nil
	}
	rows, err := b.app.FindRecordsByFilter(
		m.Collection,
		m.User+" = {:userId}",
		"", 0, 0,
		map[string]any{"userId": user.Id},
	)
	if err != nil {
		// A colour is cosmetic: fall back to the calendar's rather than fail
		// the listing.
		log.Warn("member colour lookup failed", "slug", b.src.Slug, "err", err)
		return nil
	}
	out := make(map[string]string, len(rows))
	for _, row := range rows {
		if c := row.GetString(m.Color); c != "" {
			out[row.GetString(m.Calendar)] = c
		}
	}
	return out
}

// normalizeHexColor accepts what a client sends for calendar-color and returns
// what is stored. macOS Calendar sends #RRGGBBAA; the alpha has nowhere to
// live, so it is dropped rather than stored and silently ignored. An empty
// value is a removal: the member falls back to the calendar's colour.
func normalizeHexColor(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", nil
	}
	if len(v) == 9 {
		v = v[:7]
	}
	if !hexColorRe.MatchString(v) {
		return "", webdav.NewHTTPError(http.StatusConflict,
			fmt.Errorf("calendar-color must be #RRGGBB or #RRGGBBAA"))
	}
	return strings.ToLower(v), nil
}

var hexColorRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (b *Backend) CreateCalendar(_ context.Context, _ *caldav.Calendar) error {
	// Calendars carry feature-owned setup (an owner membership row, a color, a
	// subscription URL) that a bare MKCALENDAR cannot express. Clients fall back
	// to using the calendars the web UI created.
	return fmt.Errorf("creating calendars over CalDAV is not supported")
}

func (b *Backend) ListCalendarObjects(ctx context.Context, path string, _ *caldav.CalendarCompRequest) ([]caldav.CalendarObject, error) {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return nil, err
	}

	var calID string
	var authorized []*core.Record
	if b.isInvitationsPath(path) {
		calID = invitationsCalendarID
		invited, err := b.invitedEvents(user)
		if err != nil {
			return nil, err
		}
		if authorized, err = b.hookFilterInvited(user.Id, invited); err != nil {
			return nil, err
		}
	} else {
		if calID, authorized, err = b.calendarEvents(user, path); err != nil {
			return nil, err
		}
		if authorized, err = b.hookFilterList(user.Id, calID, authorized); err != nil {
			return nil, err
		}
	}

	objects := make([]caldav.CalendarObject, 0, len(authorized))
	for _, record := range authorized {
		obj, err := b.toCalendarObject(user, record, calID)
		if err != nil {
			log.DebugContext(ctx, "skipping unencodable event",
				"slug", b.src.Slug, "recordID", record.Id, "err", err)
			continue
		}
		objects = append(objects, *obj)
	}
	return objects, nil
}

// calendarEvents returns the calendar's id and the events in it the user may
// list.
func (b *Backend) calendarEvents(user *core.Record, path string) (string, []*core.Record, error) {
	calRecord, err := b.calendarByPath(user, path, ruleList)
	if err != nil {
		return "", nil, err
	}
	calID := calRecord.Id

	// The field NAME comes from the Source (config the host materialized), not
	// from the request, so building it into the filter text is safe. Only the
	// value is a bound parameter. Same shape as webdav's listChildren.
	records, err := b.app.FindRecordsByFilter(
		b.src.EventCollection,
		b.src.Event.Calendar+" = {:calId}",
		b.src.eventSort(), 0, 0,
		map[string]any{"calId": calID},
	)
	if err != nil {
		return "", nil, err
	}

	authorized := make([]*core.Record, 0, len(records))
	for _, record := range records {
		if b.authorize(user, record, ruleList) != nil {
			continue
		}
		b.backfillUID(record)
		authorized = append(authorized, record)
	}
	return calID, authorized, nil
}

func (b *Backend) GetCalendarObject(ctx context.Context, path string, _ *caldav.CalendarCompRequest) (*caldav.CalendarObject, error) {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return nil, err
	}

	var record *core.Record
	var calID string
	if b.isInvitationsPath(path) {
		calID = invitationsCalendarID
		record, err = b.invitedEventByUID(user, extractICalUID(b.src.Prefix, path))
	} else {
		record, calID, err = b.eventByPath(user, path, ruleView)
	}
	if err != nil {
		return nil, err
	}
	// The hooks judge the event in its own calendar, also under Invitations,
	// so a hook that hides a calendar's events is not bypassed there.
	if !b.hookCanRead(user.Id, record.GetString(b.src.Event.Calendar), record) {
		return nil, errNotFound
	}
	return b.toCalendarObject(user, record, calID)
}

func (b *Backend) QueryCalendarObjects(ctx context.Context, path string, _ *caldav.CalendarQuery) ([]caldav.CalendarObject, error) {
	// Time-range filtering is left to the client: the whole collection is
	// returned and the client narrows it. Correct, if chattier than a REPORT
	// that filtered server-side.
	return b.ListCalendarObjects(ctx, path, nil)
}

func (b *Backend) PutCalendarObject(ctx context.Context, path string, cal *ical.Calendar, opts *caldav.PutCalendarObjectOptions) (*caldav.CalendarObject, error) {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return nil, err
	}

	if err := b.requirePkgWrite(user); err != nil {
		return nil, err
	}
	if b.isInvitationsPath(path) {
		return nil, errDenied
	}

	calRecord, err := b.calendarByPath(user, path, ruleView)
	if err != nil {
		return nil, err
	}
	calID := calRecord.Id

	events := cal.Events()
	if len(events) == 0 {
		return nil, fmt.Errorf("no VEVENT found in calendar data")
	}
	icalUID, err := events[0].Props.Text(ical.PropUID)
	if err != nil || icalUID == "" {
		return nil, fmt.Errorf("VEVENT must have a UID")
	}

	existing := b.findEventByUID(calID, icalUID)

	if opts != nil {
		// The stored ETag is the record's `updated` stamp (see
		// toCalendarObject); enforce the client's conditional headers against
		// it or a concurrent edit silently loses to last-writer-wins.
		etag := ""
		if existing != nil && b.src.Event.Updated != "" {
			etag = existing.GetString(b.src.Event.Updated)
		}
		if err := davcond.Check(opts.IfNoneMatch, opts.IfMatch, etag, existing != nil); err != nil {
			return nil, err
		}
	}

	if err := b.hookBeforeWrite(user.Id, calID, icalUID, existing == nil); err != nil {
		return nil, err
	}

	if existing != nil {
		// An event the caller cannot read stays a 404, so a refusal does not
		// confirm it exists.
		if err := b.authorize(user, existing, ruleView); err != nil {
			return nil, err
		}
		// UpdateRule, not CreateRule: replacing an existing event is an update,
		// and it is the rule that denies a viewer.
		if err := applyCalendarToRecord(cal, existing, b.src.Event); err != nil {
			return nil, err
		}
		if err := b.app.RunInTransaction(func(txApp core.App) error {
			return b.saveUpdate(txApp, user, existing)
		}); err != nil {
			return nil, err
		}
		return b.toCalendarObject(user, existing, calID)
	}

	collection, err := b.app.FindCollectionByNameOrId(b.src.EventCollection)
	if err != nil {
		return nil, err
	}

	record := core.NewRecord(collection)
	record.Set(b.src.Event.Calendar, calID)
	if b.src.Event.Owner != "" {
		record.Set(b.src.Event.Owner, user.Id)
	}
	record.Set(b.src.Event.UID, icalUID)

	// Schema-required fields iCalendar may omit, before the codec so anything
	// the VEVENT does carry overrides them.
	for field, value := range b.src.Event.Defaults {
		record.Set(field, value)
	}

	if err := applyCalendarToRecord(cal, record, b.src.Event); err != nil {
		return nil, err
	}

	// Authorizing a CREATE has to happen with the row present.
	//
	// CanAccessRecord evaluates the rule as a query filtered to `id = record.Id`,
	// so an unsaved record matches nothing and every create rule denies — and a
	// create rule that traverses a relation (as calendar_events' does, through
	// its calendar's memberships) could not be evaluated any other way. So save
	// inside a transaction, ask the rule, and roll back if it says no. This is
	// what PocketBase's own record-create API does. The caller can read the
	// calendar, so a refusal is a 403, not a 404.
	if err := b.app.RunInTransaction(func(txApp core.App) error {
		if err := txApp.Save(record); err != nil {
			return err
		}
		return b.checkRule(txApp, user, record, ruleCreate)
	}); err != nil {
		return nil, err
	}

	return b.toCalendarObject(user, record, calID)
}

func (b *Backend) DeleteCalendarObject(ctx context.Context, path string) error {
	user, err := b.userFromContext(ctx)
	if err != nil {
		return err
	}

	if err := b.requirePkgWrite(user); err != nil {
		return err
	}
	if b.isInvitationsPath(path) {
		return errDenied
	}

	record, calID, err := b.eventByPath(user, path, ruleView)
	if err != nil {
		return err
	}
	// The caller can read the event, so a refusal is a 403, not a 404.
	if err := b.checkRule(b.app, user, record, ruleDelete); err != nil {
		return err
	}
	if err := b.hookBeforeDelete(user.Id, calID, record); err != nil {
		return err
	}
	return b.app.Delete(record)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func (b *Backend) userFromContext(ctx context.Context) (*core.Record, error) {
	user, ok := ctx.Value(userKey).(*core.Record)
	if !ok || user == nil {
		return nil, errNotFound
	}
	return user, nil
}

// toCalendar builds the protocol view of a calendar row. memberColor is the
// caller's own colour for it, empty when they have none; the calendar's
// colour is the fallback.
func (b *Backend) toCalendar(record *core.Record, memberColor string) caldav.Calendar {
	description := ""
	if b.src.Calendar.Description != "" {
		description = record.GetString(b.src.Calendar.Description)
	}
	color := memberColor
	if color == "" && b.src.Calendar.Color != "" {
		color = record.GetString(b.src.Calendar.Color)
	}
	return caldav.Calendar{
		Path:                  b.calendarPath(record.Id),
		Name:                  record.GetString(b.src.Calendar.Name),
		Description:           description,
		Color:                 color,
		SupportedComponentSet: []string{ical.CompEvent},
	}
}

// forReader returns a copy of record as user may read it, after the app's
// OnRecordEnrich hooks.
//
// The REST API and realtime run those hooks on every record they send, and a
// package uses them to change what a caller may read (for example, to mask
// the details of an event marked private). CalDAV serves the same rows, so it
// must run the same hooks or it serves what they hide. The copy keeps the
// hooks' changes off the stored row.
func (b *Backend) forReader(user *core.Record, record *core.Record) (*core.Record, error) {
	out := record.Fresh()
	event := &core.RecordEnrichEvent{
		App: b.app,
		RequestInfo: &core.RequestInfo{
			Auth:    user,
			Method:  http.MethodGet,
			Context: core.RequestInfoContextDefault,
		},
	}
	event.Record = out
	if err := b.app.OnRecordEnrich().Trigger(event, func(*core.RecordEnrichEvent) error { return nil }); err != nil {
		return nil, err
	}
	return out, nil
}

func (b *Backend) toCalendarObject(user *core.Record, stored *core.Record, calID string) (*caldav.CalendarObject, error) {
	record, err := b.forReader(user, stored)
	if err != nil {
		return nil, err
	}
	cal, err := recordToCalendar(record, b.src.Event)
	if err != nil {
		return nil, err
	}

	var buf bytes.Buffer
	if err := ical.NewEncoder(&buf).Encode(cal); err != nil {
		return nil, err
	}

	updated := ""
	if b.src.Event.Updated != "" {
		updated = record.GetString(b.src.Event.Updated)
	}
	modTime, _ := parsePBTime(updated)

	return &caldav.CalendarObject{
		Path:          b.calendarPath(calID) + record.GetString(b.src.Event.UID) + ".ics",
		ModTime:       modTime,
		ContentLength: int64(buf.Len()),
		// UNQUOTED, to match what PutCalendarObject hands davcond.Check. The
		// library quotes it on the way out (internal.ETag.String uses %q) and
		// unquotes a client's header on the way in, so quoting here produced
		// `"\"...\""` on the wire — which no echoed If-Match could ever match
		// against the bare `updated` stamp the write path compares, silently
		// disabling the lost-update guard davcond exists to provide.
		ETag: updated,
		Data: cal,
	}, nil
}

// calendarByPath resolves the calendar id in the path and authorizes it under
// the given rule. Every failure returns errNotFound so an unauthorized path is
// indistinguishable from a missing one.
func (b *Backend) calendarByPath(user *core.Record, path string, kind ruleKind) (*core.Record, error) {
	calID := extractCalendarID(b.src.Prefix, path)
	if calID == "" {
		return nil, errNotFound
	}
	record, err := b.app.FindRecordById(b.src.CalendarCollection, calID)
	if err != nil || record == nil {
		return nil, errNotFound
	}
	if err := b.authorize(user, record, kind); err != nil {
		return nil, err
	}
	return record, nil
}

// eventByPath resolves an event object path to its record, authorizing both the
// containing calendar (view) and the event itself (under kind).
func (b *Backend) eventByPath(user *core.Record, path string, kind ruleKind) (*core.Record, string, error) {
	calRecord, err := b.calendarByPath(user, path, ruleView)
	if err != nil {
		return nil, "", err
	}

	icalUID := extractICalUID(b.src.Prefix, path)
	if icalUID == "" {
		return nil, "", errNotFound
	}

	record := b.findEventByUID(calRecord.Id, icalUID)
	if record == nil {
		return nil, "", errNotFound
	}
	if err := b.authorize(user, record, kind); err != nil {
		return nil, "", err
	}
	return record, calRecord.Id, nil
}

// findEventByUID looks up one event by its iCalendar UID within a calendar.
// Returns nil when absent — callers distinguish "create" from "update" by it.
func (b *Backend) findEventByUID(calID, icalUID string) *core.Record {
	records, err := b.app.FindRecordsByFilter(
		b.src.EventCollection,
		b.src.Event.UID+" = {:uid} && "+b.src.Event.Calendar+" = {:calId}",
		"", 1, 0,
		map[string]any{"uid": icalUID, "calId": calID},
	)
	if err != nil || len(records) == 0 {
		return nil
	}
	return records[0]
}

// backfillUID stamps a UID on an event that predates CalDAV support, so a
// client gets a stable object path for it. A failure here is not fatal: the
// event is simply skipped by the caller when it cannot be encoded.
func (b *Backend) backfillUID(record *core.Record) {
	if record.GetString(b.src.Event.UID) != "" {
		return
	}
	record.Set(b.src.Event.UID, "urn:uuid:"+uuid.NewString())
	if err := b.app.Save(record); err != nil {
		log.Warn("failed to backfill event UID",
			"slug", b.src.Slug, "recordID", record.Id, "err", err)
	}
}

func (b *Backend) calendarPath(calID string) string {
	return b.src.Prefix + "/u/cal/" + calID + "/"
}

// pathSegments returns the segments of path after prefix:
// u / cal / {calendarId} / {uid}.ics. Relative to the prefix, because a prefix
// may have more than one segment (/dav/<name>). Nil when path is not under
// prefix.
func pathSegments(prefix, path string) []string {
	rest, ok := strings.CutPrefix(path, prefix+"/")
	if !ok {
		return nil
	}
	return strings.Split(strings.Trim(rest, "/"), "/")
}

// extractCalendarID reads {calendarId} out of <prefix>/u/cal/{calendarId}/...
func extractCalendarID(prefix, path string) string {
	parts := pathSegments(prefix, path)
	if len(parts) >= 3 && parts[0] == "u" && parts[1] == "cal" {
		return parts[2]
	}
	return ""
}

// extractICalUID reads {uid} out of <prefix>/u/cal/{calendarId}/{uid}.ics
func extractICalUID(prefix, path string) string {
	parts := pathSegments(prefix, path)
	if len(parts) >= 4 && parts[0] == "u" && parts[1] == "cal" {
		return strings.TrimSuffix(parts[3], ".ics")
	}
	return ""
}

// withUser returns a context carrying the authenticated user, for the router
// glue to install once per request.
func withUser(ctx context.Context, user *core.Record) context.Context {
	return context.WithValue(ctx, userKey, user)
}

// compile-time assertion that Backend satisfies the protocol interface.
var _ caldav.Backend = (*Backend)(nil)
