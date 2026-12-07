package caldav

import (
	"errors"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-ical"
	"github.com/emersion/go-webdav/caldav"
)

// A user invited to an event by address, without a membership on its
// calendar, sees it over CalDAV in one read-only "Invitations" calendar
// (Source.Invitations). The event rules decide what they may read; this only
// gives the events a place in the listing.

const testGuestRule = `calendar_event_guests_via_event.email ?= @request.auth.email:lower`

// withInvitations adds the address table, lets the view rule admit a listed
// address, and invites the outsider to the fixture event.
func withInvitations(t *testing.T) *authzEnv {
	t.Helper()
	env := setupAuthzEnv(t)

	events, err := env.app.FindCollectionByNameOrId("calendar_events")
	if err != nil {
		t.Fatal(err)
	}
	guests := core.NewBaseCollection("calendar_event_guests")
	guests.Fields.Add(
		&core.RelationField{Name: "event", Required: true, CollectionId: events.Id, MaxSelect: 1},
		&core.TextField{Name: "email", Required: true},
	)
	if err := env.app.Save(guests); err != nil {
		t.Fatal(err)
	}
	events.ListRule = ptr(calMemberViaCalendarRule + " || " + testGuestRule)
	events.ViewRule = ptr(calMemberViaCalendarRule + " || " + testGuestRule)
	if err := env.app.Save(events); err != nil {
		t.Fatal(err)
	}

	invite := func(event *core.Record, email string) {
		row := core.NewRecord(guests)
		row.Set("event", event.Id)
		row.Set("email", email)
		if err := env.app.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	invite(env.event, "outsider@example.com")
	// The viewer is invited too, but already reaches the event through the
	// calendar; it must not appear twice in their listing.
	invite(env.event, "viewer@example.com")

	env.backend = NewBackend(env.app, invitationsSource())
	return env
}

func invitationsSource() Source {
	src := testSource
	src.Invitations = &InvitationsMap{
		Name:       "Invitations",
		Collection: "calendar_event_guests",
		Event:      "event",
		Email:      "email",
	}
	return src
}

func invitationsPath() string { return "/caldav/u/cal/" + invitationsCalendarID + "/" }

func TestInvitations_ListedReadOnlyForEveryUser(t *testing.T) {
	env := withInvitations(t)
	cals, err := env.backend.ListCalendars(env.ctx(env.outsider))
	if err != nil {
		t.Fatal(err)
	}
	if len(cals) != 1 || cals[0].Path != invitationsPath() || cals[0].Name != "Invitations" || !cals[0].ReadOnly {
		t.Fatalf("outsider calendars = %+v, want only the read-only Invitations calendar", cals)
	}
}

func TestInvitations_InvitedEventIsServed(t *testing.T) {
	env := withInvitations(t)
	objs, err := env.backend.ListCalendarObjects(env.ctx(env.outsider), invitationsPath(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(objs) != 1 || !strings.HasPrefix(objs[0].Path, invitationsPath()) {
		t.Fatalf("invitations = %+v", objs)
	}
	if got, _ := objs[0].Data.Events()[0].Props.Text(ical.PropSummary); got != "Kickoff" {
		t.Errorf("SUMMARY = %q", got)
	}

	obj, err := env.backend.GetCalendarObject(env.ctx(env.outsider), invitationsPath()+"urn:uuid:evt-1.ics", nil)
	if err != nil || obj == nil {
		t.Fatalf("GET invited event: %v", err)
	}
}

func TestInvitations_MembersDoNotSeeItTwice(t *testing.T) {
	env := withInvitations(t)
	objs, err := env.backend.ListCalendarObjects(env.ctx(env.viewer), invitationsPath(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(objs) != 0 {
		t.Errorf("a member got their calendar's event again under Invitations: %+v", objs)
	}
}

func TestInvitations_UninvitedGetsNothing(t *testing.T) {
	env := withInvitations(t)
	stranger := core.NewRecord(env.owner.Collection())
	stranger.Set("email", "stranger@example.com")
	stranger.Set("password", "password123")
	if err := env.app.Save(stranger); err != nil {
		t.Fatal(err)
	}
	objs, err := env.backend.ListCalendarObjects(env.ctx(stranger), invitationsPath(), nil)
	if err != nil || len(objs) != 0 {
		t.Fatalf("stranger invitations = %+v, %v", objs, err)
	}
	if _, err := env.backend.GetCalendarObject(env.ctx(stranger), invitationsPath()+"urn:uuid:evt-1.ics", nil); !IsNotFound(err) {
		t.Errorf("stranger GET = %v, want not found", err)
	}
}

// The Invitations calendar is a view: writes to it are refused with 403.
func TestInvitations_WritesAreForbidden(t *testing.T) {
	env := withInvitations(t)
	cal, err := recordToCalendar(env.event, testEventMap)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := env.backend.PutCalendarObject(env.ctx(env.outsider), invitationsPath()+"urn:uuid:evt-1.ics", cal, nil); !errors.Is(err, errDeniedCause) {
		t.Errorf("PUT = %v, want forbidden", err)
	}
	if err := env.backend.DeleteCalendarObject(env.ctx(env.outsider), invitationsPath()+"urn:uuid:evt-1.ics"); !errors.Is(err, errDeniedCause) {
		t.Errorf("DELETE = %v, want forbidden", err)
	}
	name := "Mine"
	if err := env.backend.UpdateCalendar(env.ctx(env.outsider), invitationsPath(), caldav.CalendarUpdate{Name: &name}); !errors.Is(err, errDeniedCause) {
		t.Errorf("PROPPATCH = %v, want forbidden", err)
	}
	if _, err := env.app.FindRecordById("calendar_events", env.event.Id); err != nil {
		t.Errorf("the event is gone: %v", err)
	}
}

// The TS read hooks see the event's real calendar, so a deployment hook that
// hides one calendar's events hides them under Invitations too.
func TestInvitations_ReadHooksSeeTheRealCalendar(t *testing.T) {
	env := withInvitations(t)
	hideTeam := &calendarHidingPoint{calendarID: env.calendar.Id}

	for name, hooks := range map[string]TSHooks{
		"canRead":    {CanRead: hideTeam},
		"filterList": {FilterList: hideTeam},
	} {
		env.backend.SetTSHooks(hooks)
		objs, err := env.backend.ListCalendarObjects(env.ctx(env.outsider), invitationsPath(), nil)
		if err != nil {
			t.Fatal(err)
		}
		if len(objs) != 0 {
			t.Errorf("%s: a hook hiding the calendar did not hide its event under Invitations", name)
		}
	}
	env.backend.SetTSHooks(TSHooks{CanRead: hideTeam})
	if _, err := env.backend.GetCalendarObject(env.ctx(env.outsider), invitationsPath()+"urn:uuid:evt-1.ics", nil); !IsNotFound(err) {
		t.Errorf("canRead GET = %v, want not found", err)
	}
}

// calendarHidingPoint denies (canRead) or filters out (filterList) everything
// in one calendar.
type calendarHidingPoint struct{ calendarID string }

func (p *calendarHidingPoint) Enabled() bool { return true }

func (p *calendarHidingPoint) Call(payload map[string]any) (any, bool, error) {
	hidden := payload["calendarId"] == p.calendarID
	if items, ok := payload["items"].([]any); ok {
		if hidden {
			return []any{}, true, nil
		}
		return items, true, nil
	}
	return !hidden, true, nil
}
