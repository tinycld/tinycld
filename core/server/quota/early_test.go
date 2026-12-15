package quota

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

func fixedLimits(lim Limits) LimitsFunc {
	return func(core.App) Limits { return lim }
}

func uploadEvent(app core.App, auth *core.Record, method, path string, contentLength int64) *core.RequestEvent {
	req := httptest.NewRequest(method, path, strings.NewReader(""))
	req.ContentLength = contentLength
	re := &core.RequestEvent{App: app}
	re.Request = req
	re.Response = httptest.NewRecorder()
	re.Auth = auth
	return re
}

func wantRefusal(t *testing.T, err error) {
	t.Helper()
	var apiErr *router.ApiError
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusRequestEntityTooLarge {
		t.Fatalf("err = %v; want a 413", err)
	}
}

func TestHeadroomForPicksTheTighterCeiling(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	if err := addOwned(t, app, alice, "a", 600); err != nil {
		t.Fatal(err)
	}
	if err := addShared(t, app, "s", 300); err != nil {
		t.Fatal(err)
	}

	h, err := HeadroomFor(app, testSources(), Limits{PerUser: 1000, PerOrg: 5000}, alice.Id, true)
	if err != nil {
		t.Fatal(err)
	}
	if !h.Limited || h.Scope != "user" || h.Available != 400 {
		t.Fatalf("headroom = %+v; want user scope with 400 available", h)
	}

	h, err = HeadroomFor(app, testSources(), Limits{PerUser: 1000, PerOrg: 1000}, alice.Id, true)
	if err != nil {
		t.Fatal(err)
	}
	if h.Scope != "organization" || h.Available != 100 {
		t.Fatalf("headroom = %+v; want organization scope with 100 available", h)
	}

	// Shared data is charged to no one, so only the org ceiling applies.
	h, err = HeadroomFor(app, testSources(), Limits{PerUser: 700}, alice.Id, false)
	if err != nil {
		t.Fatal(err)
	}
	if h.Limited {
		t.Fatalf("headroom = %+v; want unlimited for shared data with no org ceiling", h)
	}
}

func TestHeadroomForNeverNegative(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	if err := addOwned(t, app, alice, "a", 900); err != nil {
		t.Fatal(err)
	}
	h, err := HeadroomFor(app, testSources(), Limits{PerUser: 500}, alice.Id, true)
	if err != nil {
		t.Fatal(err)
	}
	if h.Available != 0 {
		t.Fatalf("available = %d; want 0 when already over the ceiling", h.Available)
	}
}

func TestRefuseEarlyRefusesABodyLargerThanTheHeadroom(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	limits := fixedLimits(Limits{PerUser: 10 << 20})

	re := uploadEvent(app, alice, http.MethodPost, "/api/collections/owned_items/records", 20<<20)
	wantRefusal(t, refuseEarly(re, testSources(), limits))

	re = uploadEvent(app, alice, http.MethodPost, "/api/collections/owned_items/records", 5<<20)
	if err := refuseEarly(re, testSources(), limits); err != nil {
		t.Fatalf("a body within the headroom was refused: %v", err)
	}
}

func TestRefuseEarlyAcceptsTheCollectionID(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	col, err := app.FindCollectionByNameOrId("owned_items")
	if err != nil {
		t.Fatal(err)
	}
	re := uploadEvent(app, alice, http.MethodPost, "/api/collections/"+col.Id+"/records", 20<<20)
	wantRefusal(t, refuseEarly(re, testSources(), fixedLimits(Limits{PerUser: 10 << 20})))
}

func TestRefuseEarlyCountsTheBytesAnUpdateReplaces(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	if err := addOwned(t, app, alice, "big", 8<<20); err != nil {
		t.Fatal(err)
	}
	record, err := app.FindFirstRecordByData("owned_items", "name", "big")
	if err != nil {
		t.Fatal(err)
	}
	// 2 MB free, but replacing the 8 MB file frees 8 MB more.
	re := uploadEvent(app, alice, http.MethodPatch, "/api/collections/owned_items/records/"+record.Id, 9<<20)
	if err := refuseEarly(re, testSources(), fixedLimits(Limits{PerUser: 10 << 20})); err != nil {
		t.Fatalf("a replacement that fits was refused: %v", err)
	}
}

func TestRefuseEarlyIgnoresOtherRequests(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	limits := fixedLimits(Limits{PerUser: 1})

	cases := []struct {
		name, method, path string
		length             int64
	}{
		{"not a source", http.MethodPost, "/api/collections/users/records", 20 << 20},
		{"not the records API", http.MethodPost, "/api/collections/owned_items/auth-with-password", 20 << 20},
		{"a read", http.MethodGet, "/api/collections/owned_items/records", 20 << 20},
		{"a small body", http.MethodPost, "/api/collections/owned_items/records", 1024},
	}
	for _, tc := range cases {
		re := uploadEvent(app, alice, tc.method, tc.path, tc.length)
		if err := refuseEarly(re, testSources(), limits); err != nil {
			t.Errorf("%s: refused: %v", tc.name, err)
		}
	}
}

func TestRefuseEarlyCutsOffABodyWithNoLength(t *testing.T) {
	app, _, alice, _ := setupQuotaApp(t)
	re := uploadEvent(app, alice, http.MethodPost, "/api/collections/owned_items/records", -1)
	re.Request.Body = io.NopCloser(strings.NewReader(strings.Repeat("x", multipartOverhead+2048)))

	if err := refuseEarly(re, testSources(), fixedLimits(Limits{PerUser: 1024})); err != nil {
		t.Fatalf("refuseEarly: %v", err)
	}
	_, err := io.ReadAll(re.Request.Body)
	var tooLarge *http.MaxBytesError
	if !errors.As(err, &tooLarge) {
		t.Fatalf("read err = %v; want the body cut off at the headroom", err)
	}
}

func TestRecordsPath(t *testing.T) {
	cases := []struct {
		path, collection, id string
		ok                   bool
	}{
		{"/api/collections/files/records", "files", "", true},
		{"/api/collections/files/records/", "files", "", true},
		{"/api/collections/files/records/abc", "files", "abc", true},
		{"/api/collections/files/auth-refresh", "", "", false},
		{"/api/collections/files/records/abc/extra", "", "", false},
		{"/api/files/files/abc/x.png", "", "", false},
	}
	for _, tc := range cases {
		collection, id, ok := recordsPath(tc.path)
		if collection != tc.collection || id != tc.id || ok != tc.ok {
			t.Errorf("recordsPath(%q) = %q, %q, %v", tc.path, collection, id, ok)
		}
	}
}
