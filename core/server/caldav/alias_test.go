package caldav

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A source that moved keeps answering at its old prefix (Source.Aliases), so a
// client set up before the move keeps syncing. Each mount writes hrefs under
// the prefix the client asked for. The new prefix has two segments, which the
// path parsing must allow.

func movedSource() Source {
	src := testSource
	src.Prefix = "/dav/events"
	src.Aliases = []string{"/caldav"}
	return src
}

func TestAliases_PrefixesAndHasPrefixCoverBoth(t *testing.T) {
	src := movedSource()
	got := strings.Join(Prefixes([]Source{src}), " ")
	for _, want := range []string{"/dav/events", "/caldav", wellKnownPath} {
		if !strings.Contains(got, want) {
			t.Errorf("Prefixes = %q, missing %q", got, want)
		}
	}
	for _, p := range []string{"/dav/events/u/cal/x/", "/caldav/u/cal/x/"} {
		if !HasPrefix([]Source{src}, p) {
			t.Errorf("HasPrefix(%q) = false", p)
		}
	}
}

func TestAliases_BothPathsServeTheEvent(t *testing.T) {
	env := setupAuthzEnv(t)
	env.owner.Set("username", "owner1")
	if err := env.app.Save(env.owner); err != nil {
		t.Fatal(err)
	}
	handler, _ := HandlerFor(env.app, []Source{movedSource()}, HostBindings{})

	for _, prefix := range []string{"/dav/events", "/caldav"} {
		path := prefix + "/u/cal/" + env.calendar.Id + "/urn:uuid:evt-1.ics"
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.SetBasicAuth("owner1", "password123")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		body, _ := io.ReadAll(rec.Body)
		if rec.Code != http.StatusOK || !strings.Contains(string(body), "SUMMARY:Kickoff") {
			t.Errorf("GET %s = %d %s", path, rec.Code, body)
		}
	}

	// Hrefs follow the prefix the client asked for.
	req := httptest.NewRequest("PROPFIND", "/caldav/u/cal/"+env.calendar.Id+"/", nil)
	req.Header.Set("Depth", "1")
	req.SetBasicAuth("owner1", "password123")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	body := rec.Body.String()
	if rec.Code != http.StatusMultiStatus || !strings.Contains(body, "/caldav/u/cal/"+env.calendar.Id+"/urn:uuid:evt-1.ics") {
		t.Errorf("PROPFIND on the alias = %d %s", rec.Code, body)
	}
	if strings.Contains(body, "/dav/events/") {
		t.Errorf("the alias answered with hrefs under the new prefix: %s", body)
	}
}

func TestAliases_WellKnownPointsAtTheNewPrefix(t *testing.T) {
	env := setupAuthzEnv(t)
	handler, _ := HandlerFor(env.app, []Source{movedSource()}, HostBindings{})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, wellKnownPath, nil))
	if loc := rec.Header().Get("Location"); loc != "/dav/events/" {
		t.Errorf(".well-known redirects to %q, want /dav/events/", loc)
	}
}
