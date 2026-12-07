package carddav

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A bad Basic credential must produce a 401 WITH a WWW-Authenticate challenge.
// Before authentication moved to the route wrapper, it reached the backend,
// whose bare davauth.ErrUnauthorized go-webdav reports as a 500 — clients read
// that as a server fault and never re-prompt for a password. Found live: a user
// of one org who probed another org's server got 500, not 401.

func davRequest(handler http.Handler, email, password string) *httptest.ResponseRecorder {
	body := `<?xml version="1.0" encoding="utf-8"?>
<C:addressbook-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:carddav">
  <D:prop><D:getetag/><C:address-data/></D:prop>
</C:addressbook-query>`
	req := httptest.NewRequest("REPORT", "/contacts/u/ab/default/", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/xml")
	req.Header.Set("Depth", "1")
	if email != "" {
		cred := base64.StdEncoding.EncodeToString([]byte(email + ":" + password))
		req.Header.Set("Authorization", "Basic "+cred)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestHandlerFor_BadCredentialIs401WithChallenge(t *testing.T) {
	app, backend, _ := setupPutAuthzApp(t)
	handler := HandlerFor(app, []Source{backend.src})

	cases := map[string]struct{ username, password string }{
		"wrong password": {"alice", "not-the-password"},
		"unknown user":   {"nobody", "Password123!"},
		"account email":  {"alice@example.com", "Password123!"},
		"no credentials": {"", ""},
	}
	for name, c := range cases {
		rec := davRequest(handler, c.username, c.password)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: status = %d, want 401", name, rec.Code)
		}
		if rec.Header().Get("WWW-Authenticate") == "" {
			t.Errorf("%s: 401 without a WWW-Authenticate challenge — clients cannot re-prompt", name)
		}
	}
}

func TestHandlerFor_GoodCredentialIsServed(t *testing.T) {
	app, backend, _ := setupPutAuthzApp(t)
	handler := HandlerFor(app, []Source{backend.src})

	// Positive control for the denials above: the same request with the right
	// password must reach the protocol handler, not the challenge.
	rec := davRequest(handler, "alice", "Password123!")
	if rec.Code == http.StatusUnauthorized || rec.Code >= 500 {
		t.Fatalf("authenticated REPORT = %d, body:\n%s", rec.Code, rec.Body.String())
	}
}
