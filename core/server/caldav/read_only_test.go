package caldav

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// A calendar the caller may not add events to is reported read-only, so a
// client greys out editing instead of letting the user make changes the server
// then refuses. The decision is the event collection's own create rule.

func TestReadOnly_ViewerCalendarIsReadOnly(t *testing.T) {
	env := setupAuthzEnv(t)
	for _, c := range []struct {
		user *core.Record
		want bool
	}{{env.owner, false}, {env.viewer, true}} {
		cals, err := env.backend.ListCalendars(env.ctx(c.user))
		if err != nil || len(cals) != 1 {
			t.Fatalf("ListCalendars(%s) = %v, %v", c.user.Email(), cals, err)
		}
		if cals[0].ReadOnly != c.want {
			t.Errorf("%s: ReadOnly = %v, want %v", c.user.Email(), cals[0].ReadOnly, c.want)
		}
		cal, err := env.backend.GetCalendar(env.ctx(c.user), env.calPath())
		if err != nil || cal.ReadOnly != c.want {
			t.Errorf("GetCalendar(%s) ReadOnly = %v (%v), want %v", c.user.Email(), cal, err, c.want)
		}
	}
	// The probe used to ask the create rule must leave nothing behind.
	if n, _ := env.app.CountRecords("calendar_events"); n != 1 {
		t.Errorf("events = %d after listing, want the one fixture event", n)
	}
}

// A read-only package grant makes every calendar read-only.
func TestReadOnly_ReadonlyGrantMakesEveryCalendarReadOnly(t *testing.T) {
	env := setupAuthzEnv(t)
	giveReadonly(t, env.app, env.owner, "calendar")
	cals, err := env.backend.ListCalendars(env.ctx(env.owner))
	if err != nil || len(cals) != 1 || !cals[0].ReadOnly {
		t.Fatalf("owner with a read-only grant: %+v, %v", cals, err)
	}
}

// On the wire: DAV:current-user-privilege-set carries write only for a
// calendar the caller may write.
func TestReadOnly_PrivilegeSetOnTheWire(t *testing.T) {
	env := setupAuthzEnv(t)
	for _, u := range []*core.Record{env.owner, env.viewer} {
		u.Set("username", strings.Split(u.Email(), "@")[0])
		if err := env.app.Save(u); err != nil {
			t.Fatal(err)
		}
	}
	handler, _ := HandlerFor(env.app, []Source{testSource}, HostBindings{})
	propfind := func(user *core.Record) string {
		req := httptest.NewRequest("PROPFIND", env.calPath(), strings.NewReader(
			`<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-privilege-set/></d:prop></d:propfind>`))
		req.Header.Set("Depth", "0")
		req.Header.Set("Content-Type", "application/xml")
		req.SetBasicAuth(user.GetString("username"), "password123")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusMultiStatus {
			t.Fatalf("PROPFIND as %s = %d %s", user.Email(), rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	if body := propfind(env.owner); !strings.Contains(body, "write") {
		t.Errorf("owner privilege set has no write: %s", body)
	}
	body := propfind(env.viewer)
	if !strings.Contains(body, "read") || strings.Contains(body, "write") {
		t.Errorf("viewer privilege set = %s, want read without write", body)
	}
}

// Deciding read-only must write nothing: no create hook fires, no row is
// saved, and no write lock is taken, on every listing.
func TestReadOnly_DecisionWritesNothing(t *testing.T) {
	env := setupAuthzEnv(t)
	fired := 0
	env.app.OnRecordCreate("calendar_events").BindFunc(func(e *core.RecordEvent) error {
		fired++
		return e.Next()
	})
	env.app.OnRecordCreateExecute("calendar_events").BindFunc(func(e *core.RecordEvent) error {
		fired++
		return e.Next()
	})
	for _, u := range []*core.Record{env.owner, env.viewer} {
		if _, err := env.backend.ListCalendars(env.ctx(u)); err != nil {
			t.Fatal(err)
		}
		if _, err := env.backend.GetCalendar(env.ctx(u), env.calPath()); err != nil {
			t.Fatal(err)
		}
	}
	if fired != 0 {
		t.Errorf("create hooks fired %d time(s) while deciding read-only", fired)
	}
}
