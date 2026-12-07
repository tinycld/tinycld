package carddav

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase"

	"tinycld.org/core/davprefix"
)

// The tree mounts at the Source's Prefix (/dav/<slug>, the reserved DAV
// namespace) and answers in full at each alias (an earlier prefix, so a client
// set up before the move keeps syncing). Each mount's hrefs stay under the path
// the client asked for. Discovery points at the Prefix.

func mountedSource() Source {
	src := Source{
		Slug:       "contacts",
		Collection: "contacts",
		ListFilter: "owner = {:ownerId}",
		UIDField:   "uid",
		OwnerField: "owner",
		Prefix:     "/dav/contacts",
		Aliases:    []string{"/contacts"},
		VCard:      VCardMap{Version: "4.0", Name: NameMap{Given: "full_name"}},
	}
	return src
}

func davDo(handler http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if method == http.MethodPut {
		req.Header.Set("Content-Type", "text/vcard")
	} else {
		req.Header.Set("Content-Type", "application/xml")
		req.Header.Set("Depth", "1")
	}
	req.SetBasicAuth("alice", "Password123!")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

const reportBody = `<?xml version="1.0" encoding="utf-8"?>
<C:addressbook-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:carddav">
  <D:prop><D:getetag/><C:address-data/></D:prop>
</C:addressbook-query>`

func TestHandlerFor_ServesPrefixAndAlias(t *testing.T) {
	app, _, _ := setupPutAuthzApp(t)
	setContactRules(t, app, `@request.auth.id != ""`, `owner = @request.auth.id`)
	handler := HandlerFor(app, []Source{mountedSource()})

	card := "BEGIN:VCARD\r\nVERSION:4.0\r\nUID:urn:uuid:moved\r\nFN:Moved\r\nEND:VCARD\r\n"
	put := davDo(handler, http.MethodPut, "/dav/contacts/u/ab/default/urn:uuid:moved.vcf", card)
	if put.Code != http.StatusCreated && put.Code != http.StatusNoContent && put.Code != http.StatusOK {
		t.Fatalf("PUT under /dav/contacts = %d, body:\n%s", put.Code, put.Body.String())
	}

	for _, prefix := range []string{"/dav/contacts", "/contacts"} {
		rec := davDo(handler, "REPORT", prefix+"/u/ab/default/", reportBody)
		if rec.Code != http.StatusMultiStatus {
			t.Fatalf("REPORT under %s = %d, body:\n%s", prefix, rec.Code, rec.Body.String())
		}
		body := rec.Body.String()
		wantHref := prefix + "/u/ab/default/urn:uuid:moved.vcf"
		if !strings.Contains(body, wantHref) {
			t.Errorf("REPORT under %s: no href %s in:\n%s", prefix, wantHref, body)
		}
		if prefix == "/contacts" && strings.Contains(body, "/dav/contacts") {
			t.Errorf("REPORT under the alias leaked a /dav/contacts href:\n%s", body)
		}

		get := davDo(handler, http.MethodGet, prefix+"/u/ab/default/urn:uuid:moved.vcf", "")
		if get.Code != http.StatusOK || !strings.Contains(get.Body.String(), "FN:Moved") {
			t.Errorf("GET under %s = %d, body:\n%s", prefix, get.Code, get.Body.String())
		}
	}

	wk := httptest.NewRecorder()
	handler.ServeHTTP(wk, httptest.NewRequest(http.MethodGet, "/.well-known/carddav", nil))
	if wk.Code != http.StatusMovedPermanently || wk.Header().Get("Location") != "/dav/contacts/" {
		t.Errorf("well-known = %d -> %q, want 301 -> /dav/contacts/", wk.Code, wk.Header().Get("Location"))
	}
}

// Register claims the Prefix and every alias in the process-wide registry, so
// no other package can mount over either, and core's CORS bypass covers both.
func TestRegister_ClaimsPrefixAndAliases(t *testing.T) {
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: t.TempDir(), HideStartBanner: true})
	if err := Register(app, []Source{mountedSource()}); err != nil {
		t.Fatalf("Register: %v", err)
	}
	prefixes := davprefix.ForApp(app)
	for _, p := range []string{"/dav/contacts/u/ab/default/", "/contacts/u/ab/default/"} {
		if !prefixes.Covers(p) {
			t.Errorf("%s is not claimed", p)
		}
	}
	if err := prefixes.Claim("other", "/contacts"); err == nil {
		t.Error("another package could claim the /contacts alias")
	}
}

// A Source without a Prefix has nowhere to mount: Register refuses it rather
// than mounting at the site root.
func TestRegister_RefusesSourceWithoutPrefix(t *testing.T) {
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: t.TempDir(), HideStartBanner: true})
	src := mountedSource()
	src.Prefix = ""
	if err := Register(app, []Source{src}); err == nil {
		t.Fatal("a Source without a Prefix was accepted")
	}
}

func TestPrefixesAndHasPrefix_FollowTheSource(t *testing.T) {
	sources := []Source{mountedSource()}
	got := map[string]bool{}
	for _, p := range Prefixes(sources) {
		got[p] = true
	}
	for _, want := range []string{"/dav/contacts", "/contacts", "/.well-known/carddav"} {
		if !got[want] {
			t.Errorf("Prefixes() lacks %s: %v", want, got)
		}
	}

	cases := map[string]bool{
		"/dav/contacts":                true,
		"/dav/contacts/u/ab/default/":  true,
		"/contacts":                    true,
		"/contacts/u/ab/default/x.vcf": true,
		"/.well-known/carddav":         true,
		"/dav/contactsx":               false,
		"/contactsx":                   false,
		"/api/health":                  false,
		"/dav/events/u/":               false,
	}
	for path, want := range cases {
		if got := HasPrefix(sources, path); got != want {
			t.Errorf("HasPrefix(%q) = %v, want %v", path, got, want)
		}
	}
}
