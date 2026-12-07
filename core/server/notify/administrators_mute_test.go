package notify

import "testing"

// Administrators honours each administrator's muted types, the same check as
// DeliverToUser, so the Settings → Notifications switches for the types core
// sends to administrators are real.
func TestAdministrators_MutedTypeIsSkippedPerAdmin(t *testing.T) {
	app := setupAdminApp(t)
	owner := seedUser(t, app, "owner@test.local", "owner", false)
	admin := seedUser(t, app, "admin@test.local", "admin", false)
	mutePreference(t, app, admin.Id, map[string]any{"core.web_form.delivery_failed": false})

	delivered, err := Administrators(app, NotifyParams{Type: "core.web_form.delivery_failed", Title: "x"})
	if err != nil {
		t.Fatal(err)
	}
	rows, err := app.FindRecordsByFilter("notifications", "1=1", "", 0, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].GetString("user") != owner.Id {
		t.Errorf("rows = %d (delivered %d), want one, for the owner who did not mute it", len(rows), delivered)
	}
}
