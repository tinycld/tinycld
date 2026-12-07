package caldav

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-ical"
	"github.com/emersion/go-webdav/caldav"
)

// The Invitations calendar (Source.Invitations).
//
// It has no row of its own: its id is a fixed word that no record id can be
// (PocketBase ids are 15 characters), and its contents are computed per user
// from the address rows. It is read-only; every write to it is a 403.

const invitationsCalendarID = "invitations"

func (b *Backend) isInvitationsPath(path string) bool {
	return b.src.Invitations != nil && extractCalendarID(b.src.Prefix, path) == invitationsCalendarID
}

func (b *Backend) invitationsCalendar() caldav.Calendar {
	return caldav.Calendar{
		Path:                  b.calendarPath(invitationsCalendarID),
		Name:                  b.src.Invitations.Name,
		SupportedComponentSet: []string{ical.CompEvent},
		ReadOnly:              true,
	}
}

// addressKey lowers an address the way the Email field stores it: trimmed,
// ASCII letters only, the same lowering SQLite's LOWER applies.
func addressKey(email string) string {
	b := []byte(strings.TrimSpace(email))
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + ('a' - 'A')
		}
	}
	return string(b)
}

// invitedEvents returns the events user is invited to by address that they
// may read and cannot already reach through a calendar they may list (those
// show in that calendar; listing them twice would duplicate them in the
// client).
func (b *Backend) invitedEvents(user *core.Record) ([]*core.Record, error) {
	m := b.src.Invitations
	email := addressKey(user.Email())
	if m == nil || email == "" {
		return nil, nil
	}
	// Field names come from the Source (config); the value is bound.
	rows, err := b.app.FindRecordsByFilter(m.Collection, m.Email+" = {:email}", "", 0, 0,
		map[string]any{"email": email})
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		if id := row.GetString(m.Event); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	events, err := b.app.FindRecordsByIds(b.src.EventCollection, ids)
	if err != nil {
		return nil, err
	}

	listable := map[string]bool{}
	out := make([]*core.Record, 0, len(events))
	for _, event := range events {
		if b.authorize(user, event, ruleView) != nil {
			continue
		}
		calID := event.GetString(b.src.Event.Calendar)
		seen, known := listable[calID]
		if !known {
			cal, err := b.app.FindRecordById(b.src.CalendarCollection, calID)
			seen = err == nil && b.authorize(user, cal, ruleList) == nil
			listable[calID] = seen
		}
		if seen {
			continue
		}
		b.backfillUID(event)
		out = append(out, event)
	}
	return out, nil
}

// hookFilterInvited runs the canRead and filterList hooks on invited events,
// once per real calendar with that calendar's id, so a deployment hook that
// hides a calendar's events also hides them under Invitations. The listing
// order is kept.
func (b *Backend) hookFilterInvited(userID string, events []*core.Record) ([]*core.Record, error) {
	byCalendar := map[string][]*core.Record{}
	var order []string
	for _, event := range events {
		calID := event.GetString(b.src.Event.Calendar)
		if _, ok := byCalendar[calID]; !ok {
			order = append(order, calID)
		}
		byCalendar[calID] = append(byCalendar[calID], event)
	}
	kept := map[string]bool{}
	for _, calID := range order {
		filtered, err := b.hookFilterList(userID, calID, byCalendar[calID])
		if err != nil {
			return nil, err
		}
		for _, event := range filtered {
			kept[event.Id] = true
		}
	}
	out := make([]*core.Record, 0, len(kept))
	for _, event := range events {
		if kept[event.Id] {
			out = append(out, event)
		}
	}
	return out, nil
}

// invitedEventByUID returns the invited event with the given UID, or
// errNotFound.
func (b *Backend) invitedEventByUID(user *core.Record, uid string) (*core.Record, error) {
	events, err := b.invitedEvents(user)
	if err != nil {
		return nil, err
	}
	for _, event := range events {
		if event.GetString(b.src.Event.UID) == uid {
			return event, nil
		}
	}
	return nil, errNotFound
}
