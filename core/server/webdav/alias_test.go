package webdav

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A source that moved keeps answering at its old prefix (Source.Aliases), so a
// client set up before the move keeps working. Each mount serves the full
// protocol and writes hrefs under the prefix the client asked for, never a
// redirect. The new prefix has two segments, which the path parsing and the
// root's display name must allow.

func movedSource() Source {
	src := testSource()
	src.Prefix = "/dav/files"
	src.Aliases = []string{"/files"}
	return src
}

func TestAliases_PrefixesAndHasPrefixCoverBoth(t *testing.T) {
	src := movedSource()
	got := strings.Join(Prefixes([]Source{src}), " ")
	for _, want := range []string{"/dav/files", "/files", wellKnownPath} {
		if !strings.Contains(got, want) {
			t.Errorf("Prefixes = %q, missing %q", got, want)
		}
	}
	for _, p := range []string{"/dav/files/Documents/", "/files/Documents/", "/dav/files", "/files"} {
		if !HasPrefix([]Source{src}, p) {
			t.Errorf("HasPrefix(%q) = false", p)
		}
	}
	if HasPrefix([]Source{src}, "/filesystem") {
		t.Error("HasPrefix(/filesystem) = true, want false")
	}
}

func TestAliases_BothPathsServeTheFile(t *testing.T) {
	app, alice, _ := setupTree(t)
	allowAuthenticated(t, app)
	docs := mkItem(t, app, alice, "Documents", "", true)
	mkFile(t, app, alice, "notes.txt", docs.Id, "hello alias")

	handler, _, err := HandlerFor(app, []Source{movedSource()}, HostBindings{})
	if err != nil {
		t.Fatal(err)
	}

	for _, prefix := range []string{"/dav/files", "/files"} {
		req := httptest.NewRequest(http.MethodGet, prefix+"/Documents/notes.txt", nil)
		req.SetBasicAuth("alice", "password123")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		body, _ := io.ReadAll(rec.Body)
		if rec.Code != http.StatusOK || string(body) != "hello alias" {
			t.Errorf("GET %s = %d %q", prefix, rec.Code, body)
		}
	}

	// Hrefs follow the prefix the client asked for.
	for _, tc := range []struct{ prefix, other string }{
		{"/files", "/dav/files/"},
		{"/dav/files", ""},
	} {
		req := httptest.NewRequest("PROPFIND", tc.prefix+"/Documents/", nil)
		req.Header.Set("Depth", "1")
		req.SetBasicAuth("alice", "password123")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		body := rec.Body.String()
		if rec.Code != http.StatusMultiStatus || !strings.Contains(body, tc.prefix+"/Documents/notes.txt") {
			t.Errorf("PROPFIND %s = %d %s", tc.prefix, rec.Code, body)
		}
		if tc.other != "" && strings.Contains(body, tc.other) {
			t.Errorf("the alias answered with hrefs under the new prefix: %s", body)
		}
	}
}

// The root's display name is the last prefix segment, so a mount under /dav
// shows as "files", not "dav/files".
func TestAliases_RootNameIsTheLastSegment(t *testing.T) {
	app, alice, _ := setupTree(t)
	allowAuthenticated(t, app)
	fs := newFS(t, app, movedSource())
	info, err := fs.Stat(ctxAs(alice), "/dav/files/")
	if err != nil {
		t.Fatal(err)
	}
	if info.Name() != "files" {
		t.Errorf("root name = %q, want files", info.Name())
	}
}

// A lock is on the file, not on the path a client used: a LOCK taken through
// the alias blocks a write to the same file through the new prefix (and the
// reverse), and the lock token works through either path.
func TestAliases_ALockThroughOnePathHoldsThroughTheOther(t *testing.T) {
	app, alice, _ := setupTree(t)
	allowAuthenticated(t, app)
	docs := mkItem(t, app, alice, "Documents", "", true)
	mkFile(t, app, alice, "notes.txt", docs.Id, "v1")

	handler, _, err := HandlerFor(app, []Source{movedSource()}, HostBindings{})
	if err != nil {
		t.Fatal(err)
	}
	do := func(method, path, body string, header map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		for k, v := range header {
			req.Header.Set(k, v)
		}
		req.SetBasicAuth("alice", "password123")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	const lockBody = `<?xml version="1.0" encoding="utf-8"?>
<lockinfo xmlns="DAV:"><lockscope><exclusive/></lockscope><locktype><write/></locktype></lockinfo>`

	for _, tc := range []struct{ lockAt, writeAt string }{
		{"/files", "/dav/files"},
		{"/dav/files", "/files"},
	} {
		lock := do("LOCK", tc.lockAt+"/Documents/notes.txt", lockBody, map[string]string{"Timeout": "Second-60"})
		token := lock.Header().Get("Lock-Token")
		if lock.Code != http.StatusOK || token == "" {
			t.Fatalf("LOCK %s = %d %s", tc.lockAt, lock.Code, lock.Body)
		}

		if rec := do(http.MethodPut, tc.writeAt+"/Documents/notes.txt", "v2", nil); rec.Code != http.StatusLocked {
			t.Errorf("PUT %s while locked via %s = %d, want 423", tc.writeAt, tc.lockAt, rec.Code)
		}
		ifHeader := map[string]string{"If": "(" + token + ")"}
		if rec := do(http.MethodPut, tc.writeAt+"/Documents/notes.txt", "v3", ifHeader); rec.Code >= 300 {
			t.Errorf("PUT %s with the token = %d, want success", tc.writeAt, rec.Code)
		}
		unlock := map[string]string{"Lock-Token": token}
		if rec := do("UNLOCK", tc.writeAt+"/Documents/notes.txt", "", unlock); rec.Code != http.StatusNoContent {
			t.Errorf("UNLOCK via %s = %d, want 204", tc.writeAt, rec.Code)
		}
	}
}

func TestAliases_WellKnownPointsAtTheNewPrefix(t *testing.T) {
	app, _, _ := setupTree(t)
	handler, _, err := HandlerFor(app, []Source{movedSource()}, HostBindings{})
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, wellKnownPath, nil))
	if loc := rec.Header().Get("Location"); loc != "/dav/files/" {
		t.Errorf(".well-known redirects to %q, want /dav/files/", loc)
	}
}
