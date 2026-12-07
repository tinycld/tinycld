package coreserver

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"tinycld.org/core/davprefix"
	"tinycld.org/core/embedpolicy"
)

// shellETag mirrors writeAppShell's ETag derivation for a shell whose injected
// body equals its source (the test app publishes no public config, so
// injectPublicConfig is a passthrough).
func shellETag(body string) string {
	sum := sha256.Sum256([]byte(body))
	return `"` + hex.EncodeToString(sum[:]) + `"`
}

// staticDirs builds a publicDir (app's own web static), a websiteDir (marketing
// site), and a releasesDir with current/app.html (the SPA shell), each populated
// from the given name→content maps. Any map may be nil/empty. Returns the three
// dir paths; an empty websiteDir map yields "" (website disabled).
func staticDirs(t *testing.T, public, website map[string]string, appHTML string) (publicDir, websiteDir, releasesDir string) {
	t.Helper()
	write := func(dir string, files map[string]string) {
		for name, content := range files {
			p := filepath.Join(dir, name)
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}

	publicDir = t.TempDir()
	write(publicDir, public)

	if len(website) > 0 {
		websiteDir = t.TempDir()
		write(websiteDir, website)
	}

	releasesDir = t.TempDir()
	if appHTML != "" {
		cur := filepath.Join(releasesDir, "current")
		if err := os.MkdirAll(cur, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(cur, "app.html"), []byte(appHTML), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return publicDir, websiteDir, releasesDir
}

func runStaticScenario(t *testing.T, publicDir, websiteDir, releasesDir string, scenario *tests.ApiScenario) {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	defer app.Cleanup()

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.RouterGroup.Any("/{path...}", StaticWithDynamicFallback(publicDir, websiteDir, releasesDir))
		return e.Next()
	})

	scenario.TestAppFactory = func(_ testing.TB) *tests.TestApp { return app }
	scenario.DisableTestAppCleanup = true
	scenario.Test(t)
}

// TestStatic_AppRouteServesShellNotWebsite is the regression guard for the bug
// this fix targets: with a marketing site present, an app route (not in website/
// or public/) must fall through to the SPA shell — NOT render the website
// homepage. Before the website lived in its own dir, an in-app rebuild's expo
// export absorbed it into the bundle and every app route served the marketing
// page.
func TestStatic_AppRouteServesShellNotWebsite(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		map[string]string{"sw.js": "// service worker"},
		map[string]string{"index.html": "<html>MARKETING HOME</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:               "app route falls back to the SPA shell, not the website",
		Method:             http.MethodGet,
		URL:                "/gizmos",
		ExpectedStatus:     http.StatusOK,
		ExpectedContent:    []string{"APP SHELL"},
		NotExpectedContent: []string{"MARKETING HOME"},
	})
}

func TestStatic_RootServesWebsiteHome(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		map[string]string{"sw.js": "// sw"},
		map[string]string{"index.html": "<html>MARKETING HOME</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "/ serves the marketing homepage",
		Method:          http.MethodGet,
		URL:             "/",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"MARKETING HOME"},
	})
}

func TestStatic_WebsiteSubpageServesFromWebsiteDir(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		nil,
		map[string]string{"docs/index.html": "<html>DOCS PAGE</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "/docs resolves to website/docs/index.html",
		Method:          http.MethodGet,
		URL:             "/docs",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"DOCS PAGE"},
	})
}

func TestStatic_AppOwnPublicFileStillServed(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		map[string]string{"sw.js": "SERVICE_WORKER_BODY"},
		map[string]string{"index.html": "<html>HOME</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "the app's own public/ file (sw.js) is served from publicDir",
		Method:          http.MethodGet,
		URL:             "/sw.js",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"SERVICE_WORKER_BODY"},
	})
}

// TestStatic_NoWebsiteDirStillServesApp confirms dev / com mode (websiteDir
// empty): / has no website index, so it falls through to the SPA shell.
func TestStatic_NoWebsiteDirStillServesApp(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		map[string]string{"sw.js": "// sw"},
		nil, // no website
		"<html>APP SHELL</html>",
	)
	if websiteDir != "" {
		t.Fatalf("expected empty websiteDir, got %q", websiteDir)
	}
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "no website: / serves the SPA shell",
		Method:          http.MethodGet,
		URL:             "/",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
	})
}

func TestDefaultWebsiteDir_StateDirSet(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", "/workspace")
	if got, want := DefaultWebsiteDir(), filepath.Join("/workspace", "website"); got != want {
		t.Fatalf("DefaultWebsiteDir() = %q, want %q", got, want)
	}
}

func TestDefaultWebsiteDir_StateDirUnsetFallsBackToRelative(t *testing.T) {
	t.Setenv("TINYCLD_STATE_DIR", "")
	if got, want := DefaultWebsiteDir(), "./website"; got != want {
		t.Fatalf("DefaultWebsiteDir() = %q, want %q", got, want)
	}
}

func TestStatic_ApiPathNeverServesShell(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		nil,
		map[string]string{"index.html": "<html>HOME</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:               "/api/* miss returns JSON 404, never the HTML shell",
		Method:             http.MethodGet,
		URL:                "/api/not-yet-registered",
		ExpectedStatus:     http.StatusNotFound,
		ExpectedContent:    []string{`"status":404`},
		NotExpectedContent: []string{"APP SHELL", "HOME"},
	})
}

// TestStatic_ShellRevalidates guards the stale-shell fix: the SPA shell must be
// served with `no-cache` + a content ETag so a reload always revalidates rather
// than serving a cached shell that pins dropped asset hashes.
func TestStatic_ShellRevalidates(t *testing.T) {
	const shell = "<html>APP SHELL</html>"
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, shell)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "shell serves no-cache + ETag",
		Method:          http.MethodGet,
		URL:             "/gizmos",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if cc := res.Header.Get("Cache-Control"); cc != "no-cache" {
				t.Errorf("Cache-Control = %q, want %q", cc, "no-cache")
			}
			if et := res.Header.Get("ETag"); et != shellETag(shell) {
				t.Errorf("ETag = %q, want %q", et, shellETag(shell))
			}
		},
	})
}

// TestStatic_ShellConditionalGet confirms a matching If-None-Match short-circuits
// to a 304 with no body — the payoff of no-cache over no-store.
func TestStatic_ShellConditionalGet(t *testing.T) {
	const shell = "<html>APP SHELL</html>"
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, shell)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:           "matching If-None-Match yields 304, empty body",
		Method:         http.MethodGet,
		URL:            "/gizmos",
		Headers:        map[string]string{"If-None-Match": shellETag(shell)},
		ExpectedStatus: http.StatusNotModified,
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if cc := res.Header.Get("Cache-Control"); cc != "no-cache" {
				t.Errorf("Cache-Control = %q, want %q", cc, "no-cache")
			}
		},
	})
}

// TestStatic_ShellStaleETagRefetches confirms a non-matching validator (a client
// holding a prior release's shell) gets the full new body, not a 304.
func TestStatic_ShellStaleETagRefetches(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, "<html>APP SHELL</html>")
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "stale If-None-Match re-sends the shell",
		Method:          http.MethodGet,
		URL:             "/gizmos",
		Headers:         map[string]string{"If-None-Match": shellETag("<html>OLD SHELL</html>")},
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
	})
}

// TestStatic_ShellPinsAssetURLsToRelease: every _expo/static URL the shell
// references carries the release id, so a bundle Expo re-emitted under an
// unchanged filename can't be satisfied from a copy cached for an earlier
// release. URLs outside _expo/static are left alone.
func TestStatic_ShellPinsAssetURLsToRelease(t *testing.T) {
	const shell = `<html><head>` +
		`<link rel="stylesheet" href="/_expo/static/css/global-1.css">` +
		`</head><body>` +
		`<script src="/_expo/static/js/web/index-abc.js" defer></script>` +
		`<script src="/sw.js"></script>` +
		`</body></html>`
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, shell)
	if err := os.WriteFile(filepath.Join(releasesDir, "current", "release-id.txt"), []byte("2026-09-15-005748-50a0598\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:           "shell asset URLs carry ?r=<release id>",
		Method:         http.MethodGet,
		URL:            "/a/gizmos",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`href="/_expo/static/css/global-1.css?r=2026-09-15-005748-50a0598"`,
			`src="/_expo/static/js/web/index-abc.js?r=2026-09-15-005748-50a0598"`,
			`src="/sw.js"`,
		},
		NotExpectedContent: []string{`sw.js?r=`},
	})
}

// TestStatic_ShellWithoutReleaseIDIsUnchanged: a release dir with no
// release-id.txt (or the dev fallback shell) has nothing to pin to and must
// not mangle the URLs.
func TestStatic_ShellWithoutReleaseIDIsUnchanged(t *testing.T) {
	const shell = `<script src="/_expo/static/js/web/index-abc.js" defer></script>`
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, shell)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:               "no release id leaves asset URLs untouched",
		Method:             http.MethodGet,
		URL:                "/a/gizmos",
		ExpectedStatus:     http.StatusOK,
		ExpectedContent:    []string{`src="/_expo/static/js/web/index-abc.js"`},
		NotExpectedContent: []string{`?r=`},
	})
}

// TestStatic_WebsiteHTMLRevalidates confirms static HTML documents (the
// marketing site's entry) are served no-cache so they too can't be
// heuristically cached and pin old asset hashes. FileFS supplies Last-Modified,
// so revalidation is a cheap 304.
func TestStatic_WebsiteHTMLRevalidates(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		nil,
		map[string]string{"index.html": "<html>MARKETING HOME</html>"},
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "website / serves no-cache",
		Method:          http.MethodGet,
		URL:             "/",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"MARKETING HOME"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if cc := res.Header.Get("Cache-Control"); cc != "no-cache" {
				t.Errorf("Cache-Control = %q, want %q", cc, "no-cache")
			}
		},
	})
}

// TestStatic_NonHTMLAssetKeepsDefault confirms the no-cache marking is scoped to
// HTML — a static JS/asset file is untouched (its caching is set elsewhere, by
// PoolAssets for hashed bundles).
func TestStatic_NonHTMLAssetKeepsDefault(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t,
		map[string]string{"sw.js": "SERVICE_WORKER_BODY"},
		nil,
		"<html>APP SHELL</html>",
	)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "sw.js is not marked no-cache by the HTML path",
		Method:          http.MethodGet,
		URL:             "/sw.js",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"SERVICE_WORKER_BODY"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if cc := res.Header.Get("Cache-Control"); cc == "no-cache" {
				t.Errorf("Cache-Control = %q; HTML-only no-cache leaked onto a non-HTML asset", cc)
			}
		},
	})
}

// The dev proxy routes the DAV paths to the server by asking it which
// prefixes the DAV servers claimed, aliases included, so the proxy names no
// package.
func TestDavPrefixesRouteListsTheClaims(t *testing.T) {
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	for _, p := range []string{"/dav/widgets", "/widgets"} {
		if err := davprefix.ForApp(app).Claim("widgets", p); err != nil {
			t.Fatal(err)
		}
	}
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.GET(davPrefixesPath, serveDavPrefixes)
		return e.Next()
	})
	(&tests.ApiScenario{
		Method:                http.MethodGet,
		URL:                   davPrefixesPath,
		ExpectedStatus:        http.StatusOK,
		ExpectedContent:       []string{`"prefixes":["/dav/widgets","/widgets"]`},
		TestAppFactory:        func(testing.TB) *tests.TestApp { return app },
		DisableTestAppCleanup: true,
	}).Test(t)
}

func TestShouldBypassCORS(t *testing.T) {
	// The fictional widgets package mounts at /dav/widgets and keeps an older
	// alias at its bare slug. Core knows both only from the registry.
	prefixes := davprefix.New()
	for _, p := range []string{"/dav/widgets", "/widgets"} {
		if err := prefixes.Claim("widgets", p); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []string{
		// The mount and its alias, which a DAV client may still use.
		"/dav/widgets", "/dav/widgets/u/x/", "/widgets", "/widgets/notes.txt",
		// /dav is reserved for protocol mounts, claimed or not.
		"/dav", "/dav/x",
		// RFC 6764 fixes these names wherever the trees mount.
		"/.well-known/caldav", "/.well-known/carddav", "/.well-known/webdav",
	} {
		if !shouldBypassCORS(prefixes, p) {
			t.Errorf("shouldBypassCORS(%q) = false, want true", p)
		}
	}
	for _, p := range []string{
		// A package with no protocol mount keeps its in-app route: matching it
		// here would route a hard load to Basic-Auth DAV instead of the app.
		"/cogs", "/widgetsmith",
		"/", "/api/health", "/settings", "/.well-known/apple-app-site-association",
	} {
		if shouldBypassCORS(prefixes, p) {
			t.Errorf("shouldBypassCORS(%q) = true, want false", p)
		}
	}
}

// --------------------------------------------------------------------------
// Framing.

// The default, and the one that matters: the workspace must never be framable.
// Nothing in the product needs it, and a framed workspace is a clickjacking
// target — the user's own session, rendered under someone else's overlay.
func TestStatic_ShellRefusesFramingByDefault(t *testing.T) {

	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, "<html>APP SHELL</html>")
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:            "an app route may not be framed",
		Method:          http.MethodGet,
		URL:             "/a/gadgets",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if got := res.Header.Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
				t.Errorf("CSP = %q, want frame-ancestors 'none'", got)
			}
		},
	})
}

// A registered package claims its own public URL and names the origins. Core
// still knows nothing about that package — the resolver is all it sees.
func TestStatic_ShellHonoursARegisteredEmbedPolicy(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, "<html>APP SHELL</html>")
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			embedpolicy.Register(app, func(r *http.Request) []string {
				if r.URL.Path == "/p/example/tok" && r.URL.Query().Get("embed") == "1" {
					return []string{"https://intranet.example.com", "https://wiki.example.com"}
				}
				return nil
			})
		},
		Name:            "an embeddable public page names its origins",
		Method:          http.MethodGet,
		URL:             "/p/example/tok?embed=1",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			want := "frame-ancestors https://intranet.example.com https://wiki.example.com"
			if got := res.Header.Get("Content-Security-Policy"); got != want {
				t.Errorf("CSP = %q, want %q", got, want)
			}
		},
	})
}

// A resolver that declines the request leaves the default in place. This is the
// path a revoked, expired or non-embeddable token takes.
func TestStatic_ShellRefusesFramingWhenTheResolverDeclines(t *testing.T) {
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, "<html>APP SHELL</html>")
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, _ *core.ServeEvent) {
			embedpolicy.Register(app, func(_ *http.Request) []string { return nil })
		},
		Name:            "a declined page falls back to 'none'",
		Method:          http.MethodGet,
		URL:             "/p/example/tok?embed=1",
		ExpectedStatus:  http.StatusOK,
		ExpectedContent: []string{"APP SHELL"},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if got := res.Header.Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
				t.Errorf("CSP = %q, want frame-ancestors 'none'", got)
			}
		},
	})
}

// A 304 carries no body, but a browser applies the CSP of the response it
// actually received — so a revalidation that omitted the directive is how a
// page silently becomes framable on its second load.
func TestStatic_ConditionalGetStillCarriesTheFramingPolicy(t *testing.T) {

	const shell = "<html>APP SHELL</html>"
	publicDir, websiteDir, releasesDir := staticDirs(t, nil, nil, shell)
	runStaticScenario(t, publicDir, websiteDir, releasesDir, &tests.ApiScenario{
		Name:           "a 304 still refuses framing",
		Method:         http.MethodGet,
		URL:            "/a/gadgets",
		Headers:        map[string]string{"If-None-Match": shellETag(shell)},
		ExpectedStatus: http.StatusNotModified,
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			if got := res.Header.Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
				t.Errorf("CSP on 304 = %q, want frame-ancestors 'none'", got)
			}
		},
	})
}
