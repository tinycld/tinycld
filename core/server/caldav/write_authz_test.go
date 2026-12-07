package caldav

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-ical"
	"github.com/emersion/go-webdav/caldav"
)

// write_authz_test.go pins what a client is told when a write is refused, when
// the update rule is judged, the per-member colour, and that records leave
// through the app's enrich hooks.

// serveAs sends one request through the real go-webdav handler as user and
// returns the response status.
func (e *authzEnv) serveAs(t *testing.T, user *core.Record, method, path, body string) int {
	t.Helper()
	handler := &caldav.Handler{Backend: e.backend, Prefix: "/caldav"}
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "text/calendar")
	}
	req = req.WithContext(withUser(req.Context(), user))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec.Code
}

func icsBody(uid, summary string) string {
	return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\n" +
		"BEGIN:VEVENT\r\nUID:" + uid + "\r\nDTSTAMP:20260726T080000Z\r\n" +
		"DTSTART:20260726T090000Z\r\nDTEND:20260726T100000Z\r\n" +
		"SUMMARY:" + summary + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
}

// --- a refused write is 403 -------------------------------------------------
//
// The caller can already see the calendar, so 403 discloses nothing; a 404 or
// a 500 tells a client the object is gone or the server is broken, and some
// clients then drop or retry the change forever.

func TestHTTP_ViewerUpdateIsForbidden(t *testing.T) {
	env := setupAuthzEnv(t)
	code := env.serveAs(t, env.viewer, http.MethodPut, env.eventPath(), icsBody("urn:uuid:evt-1", "Viewer edit"))
	if code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", code)
	}
}

func TestHTTP_ViewerCreateIsForbidden(t *testing.T) {
	env := setupAuthzEnv(t)
	code := env.serveAs(t, env.viewer, http.MethodPut, env.calPath()+"urn:uuid:new.ics", icsBody("urn:uuid:new", "Viewer create"))
	if code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", code)
	}
}

func TestHTTP_ViewerDeleteIsForbidden(t *testing.T) {
	env := setupAuthzEnv(t)
	code := env.serveAs(t, env.viewer, http.MethodDelete, env.eventPath(), "")
	if code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", code)
	}
}

func TestHTTP_HookVetoIsForbidden(t *testing.T) {
	env := setupAuthzEnv(t)
	env.backend.SetTSHooks(TSHooks{BeforeWrite: &fakePoint{enabled: true, err: errors.New("no")}})
	code := env.serveAs(t, env.owner, http.MethodPut, env.eventPath(), icsBody("urn:uuid:evt-1", "Owner edit"))
	if code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", code)
	}
}

// An outsider still gets 404: a 403 would confirm the calendar exists.
func TestHTTP_OutsiderWriteIsNotFound(t *testing.T) {
	env := setupAuthzEnv(t)
	code := env.serveAs(t, env.outsider, http.MethodPut, env.eventPath(), icsBody("urn:uuid:evt-1", "Outsider edit"))
	if code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", code)
	}
}

// --- the update rule judges the changed record ----------------------------

// A rule that only the NEW values fail. Judged against the stored record it
// passes, which is the bug: the write lands.
func TestPutCalendarObject_UpdateRuleJudgesNewValues(t *testing.T) {
	env := setupAuthzEnv(t)
	events, err := env.app.FindCollectionByNameOrId("calendar_events")
	if err != nil {
		t.Fatal(err)
	}
	events.UpdateRule = ptr(calEditorViaCalendarRule + ` && title != "forbidden"`)
	if err := env.app.Save(events); err != nil {
		t.Fatal(err)
	}

	cal, err := recordToCalendar(env.event, testEventMap)
	if err != nil {
		t.Fatal(err)
	}
	cal.Events()[0].Props.SetText(ical.PropSummary, "forbidden")

	_, err = env.backend.PutCalendarObject(env.ctx(env.owner), env.eventPath(), cal, nil)
	if err == nil {
		t.Fatal("a write the update rule refuses for its new values succeeded")
	}
	reloaded, _ := env.app.FindRecordById("calendar_events", env.event.Id)
	if got := reloaded.GetString("title"); got != "Kickoff" {
		t.Errorf("title = %q; the refused update was kept", got)
	}

	// The same rule still admits an ordinary edit.
	cal.Events()[0].Props.SetText(ical.PropSummary, "Allowed")
	if _, err := env.backend.PutCalendarObject(env.ctx(env.owner), env.eventPath(), cal, nil); err != nil {
		t.Fatalf("allowed update: %v", err)
	}
}

// --- per-member colour -----------------------------------------------------

func memberColor(t *testing.T, env *authzEnv, user *core.Record) string {
	t.Helper()
	rows, err := env.app.FindRecordsByFilter("calendar_members",
		"calendar = {:c} && user = {:u}", "", 1, 0,
		map[string]any{"c": env.calendar.Id, "u": user.Id})
	if err != nil || len(rows) == 0 {
		t.Fatalf("membership of %s: %v", user.Id, err)
	}
	return rows[0].GetString("color")
}

// A viewer may not change the shared calendar, but the colour is their own.
func TestUpdateCalendar_ViewerSetsOwnColor(t *testing.T) {
	env := setupAuthzEnv(t)
	color := "#FF8800CC"
	err := env.backend.UpdateCalendar(env.ctx(env.viewer), env.calPath(), caldav.CalendarUpdate{Color: &color})
	if err != nil {
		t.Fatalf("viewer colour PROPPATCH: %v", err)
	}
	if got := memberColor(t, env, env.viewer); got != "#ff8800" {
		t.Errorf("viewer colour = %q, want #ff8800", got)
	}
	if got := memberColor(t, env, env.owner); got != "" {
		t.Errorf("owner colour = %q; a member's colour leaked to another member", got)
	}
	reloaded, _ := env.app.FindRecordById("calendar_calendars", env.calendar.Id)
	if got := reloaded.GetString("color"); got != "#3b82f6" {
		t.Errorf("calendar colour = %q; the shared colour changed", got)
	}
}

func TestUpdateCalendar_BadColorIsRefused(t *testing.T) {
	env := setupAuthzEnv(t)
	color := "orange"
	if err := env.backend.UpdateCalendar(env.ctx(env.viewer), env.calPath(), caldav.CalendarUpdate{Color: &color}); err == nil {
		t.Fatal("a colour that is not hex was accepted")
	}
}

// A refused rename must not keep the colour written in the same PROPPATCH:
// the library reports one status for every property.
func TestUpdateCalendar_ViewerRenameIsForbiddenAndWritesNothing(t *testing.T) {
	env := setupAuthzEnv(t)
	env.ownerOnlyCalendarUpdates(t)
	name, color := "Hijacked", "#112233"
	err := env.backend.UpdateCalendar(env.ctx(env.viewer), env.calPath(), caldav.CalendarUpdate{Name: &name, Color: &color})
	if !errors.Is(err, errDeniedCause) {
		t.Fatalf("err = %v, want the forbidden sentinel", err)
	}
	reloaded, _ := env.app.FindRecordById("calendar_calendars", env.calendar.Id)
	if got := reloaded.GetString("name"); got != "Team" {
		t.Errorf("name = %q; a viewer renamed the calendar", got)
	}
	if got := memberColor(t, env, env.viewer); got != "" {
		t.Errorf("viewer colour = %q; the refused PROPPATCH kept a write", got)
	}
}

func TestUpdateCalendar_OwnerRenames(t *testing.T) {
	env := setupAuthzEnv(t)
	env.ownerOnlyCalendarUpdates(t)
	name := "Renamed"
	if err := env.backend.UpdateCalendar(env.ctx(env.owner), env.calPath(), caldav.CalendarUpdate{Name: &name}); err != nil {
		t.Fatalf("owner rename: %v", err)
	}
	reloaded, _ := env.app.FindRecordById("calendar_calendars", env.calendar.Id)
	if got := reloaded.GetString("name"); got != "Renamed" {
		t.Errorf("name = %q, want Renamed", got)
	}
}

// ownerOnlyCalendarUpdates applies the shipped calendar update rule.
func (e *authzEnv) ownerOnlyCalendarUpdates(t *testing.T) {
	t.Helper()
	calendars, err := e.app.FindCollectionByNameOrId("calendar_calendars")
	if err != nil {
		t.Fatal(err)
	}
	calendars.UpdateRule = ptr(calMemberRule + ` && calendar_members_via_calendar.role ?= "owner"`)
	if err := e.app.Save(calendars); err != nil {
		t.Fatal(err)
	}
}

func TestUpdateCalendar_OutsiderGetsNotFound(t *testing.T) {
	env := setupAuthzEnv(t)
	color := "#112233"
	err := env.backend.UpdateCalendar(env.ctx(env.outsider), env.calPath(), caldav.CalendarUpdate{Color: &color})
	if !IsNotFound(err) {
		t.Fatalf("err = %v, want the not-found sentinel", err)
	}
}

// Each member reads their own colour, and the calendar's when they have none.
func TestCalendarColor_IsTheCallersOwn(t *testing.T) {
	env := setupAuthzEnv(t)
	color := "#00aa00"
	if err := env.backend.UpdateCalendar(env.ctx(env.viewer), env.calPath(), caldav.CalendarUpdate{Color: &color}); err != nil {
		t.Fatal(err)
	}

	got, err := env.backend.GetCalendar(env.ctx(env.viewer), env.calPath())
	if err != nil {
		t.Fatal(err)
	}
	if got.Color != "#00aa00" {
		t.Errorf("viewer GetCalendar colour = %q, want #00aa00", got.Color)
	}

	list, err := env.backend.ListCalendars(env.ctx(env.owner))
	if err != nil || len(list) != 1 {
		t.Fatalf("owner ListCalendars = %v, %v", list, err)
	}
	if list[0].Color != "#3b82f6" {
		t.Errorf("owner colour = %q, want the calendar fallback #3b82f6", list[0].Color)
	}

	list, err = env.backend.ListCalendars(env.ctx(env.viewer))
	if err != nil || len(list) != 1 {
		t.Fatalf("viewer ListCalendars = %v, %v", list, err)
	}
	if list[0].Color != "#00aa00" {
		t.Errorf("viewer list colour = %q, want #00aa00", list[0].Color)
	}
}

// --- records leave through the enrich hooks --------------------------------

// A package that changes what a caller may read of a record (field masking,
// say) does it in an OnRecordEnrich hook, which the REST API and realtime run.
// CalDAV must run the same hooks or it serves what they hide.
func TestReads_RunTheEnrichHooks(t *testing.T) {
	env := setupAuthzEnv(t)
	env.app.OnRecordEnrich("calendar_events").BindFunc(func(e *core.RecordEnrichEvent) error {
		if e.RequestInfo != nil && e.RequestInfo.Auth != nil && e.RequestInfo.Auth.Id == env.viewer.Id {
			e.Record.Set("title", "Masked")
		}
		return e.Next()
	})

	obj, err := env.backend.GetCalendarObject(env.ctx(env.viewer), env.eventPath(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := obj.Data.Events()[0].Props.Text(ical.PropSummary); got != "Masked" {
		t.Errorf("viewer GET SUMMARY = %q, want the enrich hook's value", got)
	}

	objs, err := env.backend.ListCalendarObjects(env.ctx(env.viewer), env.calPath(), nil)
	if err != nil || len(objs) != 1 {
		t.Fatalf("list = %v, %v", objs, err)
	}
	if got, _ := objs[0].Data.Events()[0].Props.Text(ical.PropSummary); got != "Masked" {
		t.Errorf("viewer list SUMMARY = %q, want the enrich hook's value", got)
	}

	obj, err = env.backend.GetCalendarObject(env.ctx(env.owner), env.eventPath(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := obj.Data.Events()[0].Props.Text(ical.PropSummary); got != "Kickoff" {
		t.Errorf("owner GET SUMMARY = %q, want Kickoff", got)
	}

	reloaded, _ := env.app.FindRecordById("calendar_events", env.event.Id)
	if got := reloaded.GetString("title"); got != "Kickoff" {
		t.Errorf("stored title = %q; masking a read changed the row", got)
	}
}
