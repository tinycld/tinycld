package oauth

import (
	"net/http/httptest"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

func TestScopeForRouteMapsRegisteredRoutes(t *testing.T) {
	cases := []struct {
		method, path, want string
	}{
		{"GET", "/api/notes/search", scopeNotesRead},
		{"POST", "/api/notes/send", scopeNotesWrite},
		{"POST", "/api/widgets/upload-version", scopeWidgetsWrite},
		{"GET", "/api/widgets/export", scopeWidgetsRead},
		{"GET", "/api/collections/notes_items/records", scopeNotesRead},
		{"POST", "/api/collections/notes_items/records", scopeNotesWrite},
		{"PATCH", "/api/collections/widgets_items/records/abc", scopeWidgetsWrite},
		{"GET", "/api/collections/notes_folder_counts/records", scopeNotesRead},
		// Stored files carry the owning collection's read scope.
		{"GET", "/api/files/notes_items/rec123/body_ab12cd34ef.html", scopeNotesRead},
		{"GET", "/api/files/widgets_items/rec123/report_ab12cd34ef.pdf", scopeWidgetsRead},
		{"HEAD", "/api/files/widgets_items/rec123/report_ab12cd34ef.pdf", scopeWidgetsRead},
		// A per-record family, classified by prefix.
		{"POST", "/api/notes/items/abc123/move", scopeNotesWrite},
		// Core's own identity entries.
		{"GET", "/api/collections/users/records", ScopeProfile},
		{"GET", "/oauth/userinfo", ScopeProfile},
		// The backup ledger, which `tinycld backup list` reads through the
		// records API rather than a second endpoint rendering the same rows.
		{"GET", "/api/collections/backups/records", ScopeBackups},
		{"GET", "/api/collections/backups/records/abc123", ScopeBackups},
		// Core's forms and automation, for `tinycld form`.
		{"GET", "/api/collections/forms/records", ScopeForms},
		{"PATCH", "/api/collections/forms/records/abc", ScopeForms},
		{"POST", "/api/collections/form_publications/records", ScopeForms},
		{"GET", "/api/collections/form_submissions/records", ScopeForms},
		{"DELETE", "/api/collections/form_submissions/records/abc", ScopeForms},
		{"GET", "/api/files/form_submission_files/rec123/cv_ab12cd34ef.pdf", ScopeForms},
		{"GET", "/api/forms/hosts", ScopeForms},
		{"GET", "/api/collections/rules/records", ScopeAutomation},
		{"POST", "/api/collections/rules/records", ScopeAutomation},
		{"GET", "/api/collections/rule_runs/records", ScopeAutomation},
		{"GET", "/api/collections/automation_catalog/records", ScopeAutomation},
		{"POST", "/api/automation/rules/abc/run", ScopeAutomation},
		{"POST", "/api/automation/rules/abc/records/def/run", ScopeAutomation},
		{"GET", "/api/collections/reports/records", ScopeReports},
		{"GET", "/api/collections/reports/records/abc", ScopeReports},
		{"POST", "/api/reports/run", ScopeReports},
		{"POST", "/api/reports/export", ScopeReports},
	}
	for _, c := range cases {
		if got := ScopeForRoute(c.method, c.path); !onlyScope(got, c.want) {
			t.Errorf("ScopeForRoute(%s %s) = %q, want %q", c.method, c.path, got, c.want)
		}
	}
}

func TestScopeForRouteDefaultDenies(t *testing.T) {
	// Default deny: a route no rule covers must return "" so the middleware
	// refuses it for OAuth callers rather than silently allowing it.
	denied := []struct{ method, path, why string }{
		{"POST", "/api/admin/packages/install", "uncovered admin route"},
		{"GET", "/api/collections/pkg_registry/records", "uncovered collection"},
		{"POST", "/api/collections/notes_folder_counts/records", "read-only collection"},
		{"PATCH", "/api/collections/users/records/abc", "identity is read-only"},
		{"POST", "/api/collections/backups/records", "the ledger is written by the server, never by a token"},
		{"DELETE", "/api/collections/backups/records/abc", "the ledger is written by the server, never by a token"},
		{"POST", "/api/notes/items/", "bare prefix of a per-record family"},
		{"GET", "/api/notes/items/abc123/move", "prefix family is method-specific"},
		{"GET", "/api/notes/send", "exact endpoints are method-specific"},
		{"POST", "/api/collections/rule_runs/records", "the run history is written by the engine"},
		{"POST", "/api/collections/automation_catalog/records", "the catalog is written by the server"},
		{"POST", "/api/automation/rules/", "bare prefix of the rule family"},
		{"POST", "/api/forms/hosts", "the hosts route is read-only"},
	}
	for _, d := range denied {
		if got := ScopeForRoute(d.method, d.path); len(got) != 0 {
			t.Errorf("ScopeForRoute(%s %s) = %q, want default-deny: %s", d.method, d.path, got, d.why)
		}
	}
}

func TestScopeForRouteFilePaths(t *testing.T) {
	denied := []struct{ method, path, why string }{
		{"POST", "/api/files/token", "a file token minted by a bearer would bypass the scope table"},
		{"GET", "/api/files/oauth_clients/rec123/logo_ab12cd34ef.png", "unclassified collection"},
		{"GET", "/api/files/pkg_registry/rec123/bundle_ab12cd34ef.zip", "unclassified collection"},
		{"POST", "/api/files/widgets_items/rec123/report_ab12cd34ef.pdf", "no write goes through /api/files/"},
		{"DELETE", "/api/files/widgets_items/rec123/report_ab12cd34ef.pdf", "no write goes through /api/files/"},
		{"GET", "/api/files/widgets_items/rec123", "missing filename segment"},
		{"GET", "/api/files/widgets_items", "missing record and filename segments"},
		{"GET", "/api/files//rec123/name.pdf", "empty collection segment"},
	}
	for _, d := range denied {
		if got := ScopeForRoute(d.method, d.path); len(got) != 0 {
			t.Errorf("ScopeForRoute(%s %s) = %q, want default-deny: %s",
				d.method, d.path, got, d.why)
		}
	}
}

func TestFileCollectionFromPath(t *testing.T) {
	cases := []struct {
		path string
		want string
		ok   bool
	}{
		{"/api/files/widgets_items/rec123/name_ab12cd34ef.pdf", "widgets_items", true},
		{"/api/files/notes_items/rec123/body_ab12cd34ef.html", "notes_items", true},
		{"/api/files/token", "", false},
		{"/api/files/widgets_items/rec123", "", false},
		{"/api/files/widgets_items/rec123/", "", false},
		{"/api/files//rec123/name.pdf", "", false},
		{"/api/files/widgets_items//name.pdf", "", false},
		{"/api/collections/widgets_items/records", "", false},
	}
	for _, c := range cases {
		got, ok := fileCollectionFromPath(c.path)
		if got != c.want || ok != c.ok {
			t.Errorf("fileCollectionFromPath(%q) = (%q, %v), want (%q, %v)",
				c.path, got, ok, c.want, c.ok)
		}
	}
}

func TestScopeForRouteAllowsUnauthenticatedPublicRoutes(t *testing.T) {
	// These carry no user data and must stay reachable so a CLI can probe a
	// host and complete a login before it holds any grant.
	for _, p := range []string{
		"/api/health",
		"/api/org-info",
		"/oauth/token",
		"/oauth/device",
		"/api/cli/downloads",
		"/api/cli/download/darwin-arm64",
	} {
		if got := ScopeForRoute("GET", p); !got.isExempt() {
			t.Errorf("ScopeForRoute(GET %s) = %q, want exempt", p, got)
		}
	}
}

// TestScopeForRouteDeniesConsentEndpoints is the regression test for the
// privilege-escalation finding: exemptPaths used to list the blanket prefix
// "/oauth/", which made ScopeForRoute return scopeExempt for the consent and
// grant-management routes too. That let ANY OAuth access token — however
// narrowly scoped — reach handleApproveDevice/handleDenyDevice/handleAuthorize
// and mint or kill grants with no browser and no human consent. These routes
// must now default-deny ("") for an OAuth bearer, same as any other
// unclassified route.
func TestScopeForRouteDeniesConsentEndpoints(t *testing.T) {
	cases := []struct {
		method, path string
	}{
		{"GET", "/oauth/authorize/info"},
		{"POST", "/oauth/authorize/approve"},
		{"POST", "/oauth/authorize/deny"},
		{"POST", "/oauth/authorize"},
		{"POST", "/oauth/grants/abc123/revoke"},
	}
	for _, c := range cases {
		if got := ScopeForRoute(c.method, c.path); len(got) != 0 {
			t.Errorf("ScopeForRoute(%s %s) = %q, want \"\" (default deny) — "+
				"an OAuth bearer token must never reach a consent/management endpoint",
				c.method, c.path, got)
		}
	}
}

func TestMintAccessTokenCarriesGrantClaim(t *testing.T) {
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)

	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}

	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}
	if token == "" {
		t.Fatal("MintAccessToken returned empty token")
	}

	// The grant id must be recoverable from the token, or the middleware has
	// nothing to look up.
	if got := grantIDFromToken(token); got != grant.GetString("jti") {
		t.Fatalf("grantIDFromToken = %q, want %q", got, grant.GetString("jti"))
	}
	if !IsOAuthToken(token) {
		t.Fatal("IsOAuthToken must recognize a minted access token")
	}
}

func TestMintedTokenResolvesThroughPocketBase(t *testing.T) {
	// The load-bearing claim of the whole design: an OAuth access token is an
	// ordinary PB auth token, so PB's own resolver accepts it and every
	// existing endpoint keeps working with no per-endpoint change.
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)

	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}

	resolved, err := app.FindAuthRecordByToken(token, core.TokenTypeAuth)
	if err != nil {
		t.Fatalf("PocketBase rejected an OAuth access token: %v", err)
	}
	if resolved.Id != userID {
		t.Fatalf("resolved user %s, want %s", resolved.Id, userID)
	}
}

func TestIsOAuthTokenRejectsPlainAuthToken(t *testing.T) {
	app := newSchemaApp(t)
	userID, _ := seedUserAndClient(t, app)
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	// A normal web-session token carries no grant claim; the middleware must
	// leave it entirely alone.
	plain, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("NewAuthToken: %v", err)
	}
	if IsOAuthToken(plain) {
		t.Fatal("a plain web-session token must not be treated as an OAuth token")
	}
}

func TestAccessTokenTTLIsShorterThanRefresh(t *testing.T) {
	if AccessTokenTTL >= RefreshTokenTTL {
		t.Fatalf("AccessTokenTTL (%v) must be shorter than RefreshTokenTTL (%v)",
			AccessTokenTTL, RefreshTokenTTL)
	}
	if AccessTokenTTL > 24*time.Hour {
		t.Fatalf("AccessTokenTTL (%v) is too long for a bearer token", AccessTokenTTL)
	}
}

// TestMiddlewarePriorityRunsBeforePocketBase is the assertion that catches a
// priority flip. PocketBase's loadAuthToken short-circuits on e.Auth != nil
// (apis/middlewares.go), so if our priority number were not strictly less
// than PocketBase's, PB's middleware would run first, populate e.Auth from
// the raw signature alone, and our grant/scope check below would never run —
// silently disabling revocation for every OAuth access token.
func TestMiddlewarePriorityRunsBeforePocketBase(t *testing.T) {
	if middlewarePriority >= apis.DefaultLoadAuthTokenMiddlewarePriority {
		t.Fatalf("middlewarePriority %d must be < PocketBase's loadAuthToken priority %d, "+
			"or PB sets e.Auth first and the grant check is bypassed",
			middlewarePriority, apis.DefaultLoadAuthTokenMiddlewarePriority)
	}
}

// newRequestEvent builds a bare *core.RequestEvent the way vapid_admin_test.go
// does, so enforceGrant can be called directly without standing up a router.
func newRequestEvent(app core.App, method, path, bearer string) *core.RequestEvent {
	req := httptest.NewRequest(method, path, nil)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	re := &core.RequestEvent{App: app}
	re.Request = req
	re.Response = httptest.NewRecorder()
	return re
}

// apiStatus extracts the HTTP status enforceGrant refused with, or 0 if err
// is not the *router.ApiError enforceGrant is documented to return.
func apiStatus(err error) int {
	apiErr, ok := err.(*router.ApiError)
	if !ok {
		return 0
	}
	return apiErr.Status
}

func TestEnforceGrantLeavesPlainTokenAlone(t *testing.T) {
	// A web-session token carries no tcg claim. enforceGrant must not touch
	// e.Auth for it at all — that is PocketBase's own loadAuthToken's job,
	// which runs after us and resolves the signature normally.
	app := newSchemaApp(t)
	userID, _ := seedUserAndClient(t, app)
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	plain, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("NewAuthToken: %v", err)
	}

	re := newRequestEvent(app, "GET", "/api/notes/search", plain)
	if err := enforceGrant(re); err != nil {
		t.Fatalf("enforceGrant on a plain token returned an error: %v", err)
	}
	if re.Auth != nil {
		t.Fatal("enforceGrant must not set e.Auth for a non-OAuth token")
	}
}

func TestEnforceGrantAllowsInScopeRequest(t *testing.T) {
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)
	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}

	re := newRequestEvent(app, "GET", "/api/notes/search", token)
	if err := enforceGrant(re); err != nil {
		t.Fatalf("enforceGrant on an in-scope request returned an error: %v", err)
	}
	if re.Auth == nil || re.Auth.Id != userID {
		t.Fatalf("enforceGrant must set e.Auth to the grant's user; got %v", re.Auth)
	}
}

func TestEnforceGrantRejectsOutOfScopeRequest(t *testing.T) {
	// This is the assertion that must fail if the scope check is ever
	// removed or short-circuited: a grant scoped to notes:read only must not
	// authorize a widgets:write route.
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)
	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}

	re := newRequestEvent(app, "POST", "/api/widgets/upload-version", token)
	err = enforceGrant(re)
	if err == nil {
		t.Fatal("enforceGrant must refuse a request outside the grant's scopes")
	}
	if got := apiStatus(err); got != 403 {
		t.Fatalf("enforceGrant out-of-scope status = %d, want 403 (%v)", got, err)
	}
	if re.Auth != nil {
		t.Fatal("enforceGrant must not set e.Auth when it refuses the request")
	}
}

func TestEnforceGrantRejectsRevokedGrant(t *testing.T) {
	// The single most important property of the whole design: revoking a
	// grant must take effect on the very next request, even though the JWT
	// signature on the already-issued access token is still perfectly valid.
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)
	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}
	if err := RevokeGrant(app, grant.Id); err != nil {
		t.Fatalf("RevokeGrant: %v", err)
	}

	re := newRequestEvent(app, "GET", "/api/notes/search", token)
	err = enforceGrant(re)
	if err == nil {
		t.Fatal("enforceGrant must refuse a revoked grant's access token")
	}
	if got := apiStatus(err); got != 401 {
		t.Fatalf("enforceGrant revoked-grant status = %d, want 401 (%v)", got, err)
	}
	if re.Auth != nil {
		t.Fatal("enforceGrant must not set e.Auth for a revoked grant")
	}
}

func TestEnforceGrantDefaultDeniesUncoveredRoute(t *testing.T) {
	// A route the scope table does not know about must be refused for OAuth
	// callers even though the grant and token are otherwise perfectly valid.
	app := newSchemaApp(t)
	userID, clientID := seedUserAndClient(t, app)
	grant, err := NewGrant(app, userID, clientID, []string{scopeNotesRead}, "active")
	if err != nil {
		t.Fatalf("NewGrant: %v", err)
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		t.Fatalf("find user: %v", err)
	}
	token, err := MintAccessToken(app, user, grant, AccessTokenTTL)
	if err != nil {
		t.Fatalf("MintAccessToken: %v", err)
	}

	re := newRequestEvent(app, "POST", "/api/admin/packages/install", token)
	err = enforceGrant(re)
	if err == nil {
		t.Fatal("enforceGrant must refuse a route not covered by the scope table")
	}
	if got := apiStatus(err); got != 403 {
		t.Fatalf("enforceGrant uncovered-route status = %d, want 403 (%v)", got, err)
	}
	if re.Auth != nil {
		t.Fatal("enforceGrant must not set e.Auth when it default-denies")
	}
}

// onlyScope reports whether the rule is exactly the one expected scope. Most
// routes are governed by a single scope; the any-of cases assert membership
// explicitly instead.
func onlyScope(got ScopeRule, want string) bool {
	return len(got) == 1 && got[0] == want
}

func TestScopeForRouteAnyOfSharedCollections(t *testing.T) {
	// labels is a core collection both fixture packages register. Requiring
	// both scopes would make labelling notes impossible for a notes-only
	// grant, so either package's scope satisfies the route.
	read := ScopeForRoute("GET", "/api/collections/labels/records")
	if !read.SatisfiedBy([]string{scopeNotesRead}) {
		t.Error("labels read must be reachable with notes:read alone")
	}
	if !read.SatisfiedBy([]string{scopeWidgetsRead}) {
		t.Error("labels read must be reachable with widgets:read alone")
	}
	if read.SatisfiedBy([]string{scopeNotesWrite, scopeWidgetsWrite}) {
		t.Error("labels read must NOT be satisfied by write-only scopes")
	}

	write := ScopeForRoute("POST", "/api/collections/labels/records")
	if !write.SatisfiedBy([]string{scopeNotesWrite}) {
		t.Error("labels write must be reachable with notes:write alone")
	}
	if !write.SatisfiedBy([]string{scopeWidgetsWrite}) {
		t.Error("labels write must be reachable with widgets:write alone")
	}
	if write.SatisfiedBy([]string{scopeNotesRead, scopeWidgetsRead}) {
		t.Error("labels write must NOT be satisfied by read-only scopes")
	}
}

// One package's scope never opens another package's surface, however the
// registrations are shaped.
func TestScopeForRouteKeepsPackagesApart(t *testing.T) {
	for _, r := range []struct{ method, path string }{
		{"GET", "/api/notes/search"},
		{"GET", "/api/collections/notes_items/records"},
		{"POST", "/api/notes/items/abc123/move"},
		{"GET", "/api/files/notes_items/rec123/body_ab12cd34ef.html"},
	} {
		if ScopeForRoute(r.method, r.path).SatisfiedBy([]string{scopeWidgetsRead, scopeWidgetsWrite}) {
			t.Errorf("%s %s is reachable with another package's scopes", r.method, r.path)
		}
	}
}
