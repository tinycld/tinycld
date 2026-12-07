package caldav

import (
	"testing"
	"time"

	"github.com/emersion/go-ical"
)

// iCalendar's DTEND of an all-day event is exclusive: a one-day event on the
// 26th ends on the 27th. A source whose End holds the last day instead
// (AllDayEndInclusive) needs the day added on the way out and taken off on
// the way in, or every all-day event grows a day per round trip.

func inclusiveMap() EventMap {
	m := testEventMap
	m.AllDayEndInclusive = true
	return m
}

func dateOf(t *testing.T, cal *ical.Calendar, prop string) string {
	t.Helper()
	p := cal.Events()[0].Props.Get(prop)
	if p == nil {
		t.Fatalf("no %s emitted", prop)
	}
	if p.Params.Get("VALUE") != "DATE" {
		t.Errorf("%s VALUE = %q, want DATE", prop, p.Params.Get("VALUE"))
	}
	return p.Value
}

func TestAllDay_ExportAddsADayToTheInclusiveEnd(t *testing.T) {
	record := newEventRecord(t, map[string]any{
		"ical_uid": "urn:uuid:allday",
		"all_day":  true,
		"start":    "2026-07-26 00:00:00.000Z",
		"end":      "2026-07-26 00:00:00.000Z",
	})
	cal, err := recordToCalendar(record, inclusiveMap())
	if err != nil {
		t.Fatal(err)
	}
	if got := dateOf(t, cal, ical.PropDateTimeStart); got != "20260726" {
		t.Errorf("DTSTART = %q", got)
	}
	if got := dateOf(t, cal, ical.PropDateTimeEnd); got != "20260727" {
		t.Errorf("DTEND = %q, want 20260727 (exclusive)", got)
	}
}

func allDayVEvent(start, end string) *ical.Calendar {
	cal := ical.NewCalendar()
	event := ical.NewEvent()
	event.Props.SetText(ical.PropUID, "urn:uuid:allday-in")
	for prop, value := range map[string]string{ical.PropDateTimeStart: start, ical.PropDateTimeEnd: end} {
		if value == "" {
			continue
		}
		p := ical.NewProp(prop)
		p.Value = value
		p.Params.Set("VALUE", "DATE")
		event.Props.Set(p)
	}
	cal.Children = append(cal.Children, event.Component)
	return cal
}

func TestAllDay_ImportTakesTheDayOffTheExclusiveEnd(t *testing.T) {
	cases := []struct{ name, dtStart, dtEnd, wantEnd string }{
		{"one day", "20260726", "20260727", "2026-07-26 00:00:00.000Z"},
		{"three days", "20260726", "20260729", "2026-07-28 00:00:00.000Z"},
		// RFC 5545: a DATE start with no DTEND lasts one day.
		{"no DTEND", "20260726", "", "2026-07-26 00:00:00.000Z"},
		// Malformed (end not after start): never end before the start.
		{"DTEND equals DTSTART", "20260726", "20260726", "2026-07-26 00:00:00.000Z"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			record := newEventRecord(t, nil)
			if err := applyCalendarToRecord(allDayVEvent(tc.dtStart, tc.dtEnd), record, inclusiveMap()); err != nil {
				t.Fatal(err)
			}
			if got := record.GetString("start"); got != "2026-07-26 00:00:00.000Z" {
				t.Errorf("start = %q", got)
			}
			if got := record.GetString("end"); got != tc.wantEnd {
				t.Errorf("end = %q, want %q", got, tc.wantEnd)
			}
		})
	}
}

// Export then import returns the stored dates unchanged.
func TestAllDay_RoundTripKeepsTheDates(t *testing.T) {
	record := newEventRecord(t, map[string]any{
		"ical_uid": "urn:uuid:allday",
		"all_day":  true,
		"start":    "2026-07-26 00:00:00.000Z",
		"end":      "2026-07-28 00:00:00.000Z",
	})
	cal, err := recordToCalendar(record, inclusiveMap())
	if err != nil {
		t.Fatal(err)
	}
	back := newEventRecord(t, nil)
	if err := applyCalendarToRecord(cal, back, inclusiveMap()); err != nil {
		t.Fatal(err)
	}
	if back.GetString("end") != "2026-07-28 00:00:00.000Z" || back.GetString("start") != "2026-07-26 00:00:00.000Z" {
		t.Errorf("round trip = %s .. %s", back.GetString("start"), back.GetString("end"))
	}
}

// Timed events and a source without the option are unchanged.
func TestAllDay_TimedAndExclusiveSourcesUnchanged(t *testing.T) {
	timed := newEventRecord(t, map[string]any{
		"ical_uid": "urn:uuid:timed",
		"start":    "2026-07-26 09:00:00.000Z",
		"end":      "2026-07-26 10:00:00.000Z",
	})
	cal, err := recordToCalendar(timed, inclusiveMap())
	if err != nil {
		t.Fatal(err)
	}
	end, _ := cal.Events()[0].Props.Get(ical.PropDateTimeEnd).DateTime(time.UTC)
	if !end.Equal(time.Date(2026, 7, 26, 10, 0, 0, 0, time.UTC)) {
		t.Errorf("timed DTEND = %v", end)
	}

	record := newEventRecord(t, nil)
	if err := applyCalendarToRecord(allDayVEvent("20260726", "20260727"), record, testEventMap); err != nil {
		t.Fatal(err)
	}
	if got := record.GetString("end"); got != "2026-07-27 00:00:00.000Z" {
		t.Errorf("exclusive source end = %q, want DTEND as is", got)
	}
}
