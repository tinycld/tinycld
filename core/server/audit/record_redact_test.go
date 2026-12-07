package audit

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

// RedactRecord redacts fields for some records only: a fictional gadgets
// package keeps the serial of a gadget whose color is "secret" out of the log,
// and logs other gadgets' serials as usual. Driven through the records API so
// the hooks bindCollection binds are the ones under test.

func secretSerial(record *core.Record) []string {
	if record.GetString("color") == "secret" {
		return []string{"serial"}
	}
	return nil
}

func setupRecordRedact(t *testing.T) (*tests.TestApp, *core.Record, string) {
	t.Helper()
	app, rec := redactTestApp(t)
	bindCollection(app, "gadgets", &CollectionConfig{RedactRecord: secretSerial})
	return app, rec, superuserToken(t, app)
}

func gadgetRequest(t *testing.T, app *tests.TestApp, token, method, url, body string) {
	t.Helper()
	s := &tests.ApiScenario{
		Method:                method,
		URL:                   url,
		Headers:               map[string]string{"Authorization": token, "Content-Type": "application/json"},
		ExpectedStatus:        map[string]int{http.MethodPatch: 200, http.MethodDelete: 204}[method],
		TestAppFactory:        func(_ testing.TB) *tests.TestApp { return app },
		DisableTestAppCleanup: true,
	}
	if body != "" {
		s.Body = strings.NewReader(body)
	}
	if method == http.MethodPatch {
		s.ExpectedContent = []string{`"`}
	}
	s.Test(t)
}

func waitForAuditRow(t *testing.T, app core.App, action, recordID string) *core.Record {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		rows, err := app.FindRecordsByFilter("audit_logs",
			"action = {:a} && resource_id = {:id}", "", 0, 0,
			map[string]any{"a": action, "id": recordID})
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) > 0 {
			return rows[0]
		}
		if time.Now().After(deadline) {
			t.Fatalf("no %q audit row for %s", action, recordID)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// Becoming secret hides the serial on both sides of the change: the old value
// must not stay readable in the diff that makes the record secret.
func TestRecordRedact_UpdateToSecretHidesTheField(t *testing.T) {
	app, rec, token := setupRecordRedact(t)
	gadgetRequest(t, app, token, http.MethodPatch,
		"/api/collections/gadgets/records/"+rec.Id, `{"color":"secret","serial":"B2"}`)

	raw := waitForAuditRow(t, app, "updated", rec.Id).GetString("changes")
	if strings.Contains(raw, "A1") || strings.Contains(raw, "B2") {
		t.Fatalf("the diff leaks the serial: %s", raw)
	}
	if !strings.Contains(raw, RedactedValue) {
		t.Errorf("the diff does not say the serial changed: %s", raw)
	}
}

func TestRecordRedact_DeleteSnapshotOfSecretRecord(t *testing.T) {
	app, rec := redactTestApp(t)
	rec.Set("color", "secret")
	if err := app.Save(rec); err != nil {
		t.Fatal(err)
	}
	bindCollection(app, "gadgets", &CollectionConfig{RedactRecord: secretSerial})
	token := superuserToken(t, app)

	gadgetRequest(t, app, token, http.MethodDelete, "/api/collections/gadgets/records/"+rec.Id, "")
	raw := waitForAuditRow(t, app, "deleted", rec.Id).GetString("snapshot")
	if strings.Contains(raw, "A1") || !strings.Contains(raw, `"serial":"[redacted]"`) {
		t.Fatalf("snapshot = %s", raw)
	}
}

// A record the hook does not mark keeps its values in the log.
func TestRecordRedact_OtherRecordsAreLoggedAsUsual(t *testing.T) {
	app, rec, token := setupRecordRedact(t)
	gadgetRequest(t, app, token, http.MethodPatch,
		"/api/collections/gadgets/records/"+rec.Id, `{"serial":"B2"}`)

	raw := waitForAuditRow(t, app, "updated", rec.Id).GetString("changes")
	if !strings.Contains(raw, "A1") || !strings.Contains(raw, "B2") {
		t.Fatalf("an unmarked record lost its values: %s", raw)
	}
}

func superuserToken(t *testing.T, app core.App) string {
	t.Helper()
	superusers, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	su := core.NewRecord(superusers)
	su.SetEmail("audit-redact@test.local")
	su.SetPassword("1234567890")
	if err := app.Save(su); err != nil {
		t.Fatal(err)
	}
	token, err := su.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	return token
}
