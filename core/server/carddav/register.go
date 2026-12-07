package carddav

import (
	"context"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-webdav/carddav"

	"tinycld.org/core/davauth"
	"tinycld.org/core/davprefix"
)

const basicRealm = "TinyCld CardDAV"

// wellKnownCardDAV is the RFC 6764 discovery alias. Clients probe this exact
// path, so it is fixed no matter where the tree mounts. It redirects to the
// first source's Prefix.
const wellKnownCardDAV = "/.well-known/carddav"

// Register mounts the CardDAV routes on serve for the single-org app, backed by
// the given sources. Each source mounts at its Prefix and at each of its
// Aliases, every mount a full protocol tree with hrefs under itself. Uses
// singleOrgScope: the process is one org, each user sees one book of the
// contacts they own. A no-op when no sources are registered. Core already
// installs the CORS bypass for claimed prefixes, so this only adds the
// protocol handler + Basic-Auth challenge + .well-known redirect.
//
// Errors when a prefix is unusable or already claimed by another package — see
// davprefix. Failing here names the packages involved, instead of leaving a
// mount that shadows the REST API or panics the ServeMux at boot.
func Register(app *pocketbase.PocketBase, sources []Source) error {
	if len(sources) == 0 {
		return nil
	}

	prefixes := davprefix.ForApp(app)
	var mounts []Source
	for _, src := range sources {
		for _, mount := range src.mounts() {
			if err := prefixes.Claim(mount.Slug, mount.Prefix); err != nil {
				return err
			}
			mounts = append(mounts, mount)
		}
	}

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		for _, mount := range mounts {
			serve := authenticated(app, newHandler(app, mount))
			route := func(re *core.RequestEvent) error {
				serve(re.Response, re.Request)
				return nil
			}
			e.Router.Any(mount.Prefix+"/{path...}", route)
			e.Router.Any(mount.Prefix, route)
		}

		// Once, not per source: the router would bind the same route twice.
		wellKnownTarget := sources[0].Prefix + "/"
		e.Router.Any(wellKnownCardDAV, func(re *core.RequestEvent) error {
			http.Redirect(re.Response, re.Request, wellKnownTarget, http.StatusMovedPermanently)
			return nil
		})

		return e.Next()
	})

	return nil
}

// HandlerFor builds a standalone CardDAV http.Handler for ONE org, backed by that
// org's app, using singleOrgScope (the whole DB is the org — the one-org-per-
// process model). The returned handler covers each source's Prefix and Aliases
// (and every path under them) and /.well-known/carddav, applying the
// Basic-Auth challenge itself. Returns nil when no sources are given (nothing
// to serve).
//
// The app is taken as core.App — the minimal interface the backend actually
// needs (record Save/Delete/find are all core.App methods). That lets any host
// drive it without holding a concrete *pocketbase.PocketBase.
func HandlerFor(app core.App, sources []Source) http.Handler {
	if len(sources) == 0 {
		return nil
	}

	mux := http.NewServeMux()
	for _, src := range sources {
		for _, mount := range src.mounts() {
			serve := authenticated(app, newHandler(app, mount))
			mux.HandleFunc(mount.Prefix, serve)
			mux.HandleFunc(mount.Prefix+"/", serve)
		}
	}

	// Once, not per source: http.ServeMux panics on a duplicate pattern.
	wellKnownTarget := sources[0].Prefix + "/"
	mux.HandleFunc(wellKnownCardDAV, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, wellKnownTarget, http.StatusMovedPermanently)
	})
	return mux
}

// newHandler is the protocol handler for one mount of a source.
func newHandler(app core.App, mount Source) http.Handler {
	return &carddav.Handler{Backend: newBackend(app, mount), Prefix: mount.Prefix}
}

// authenticated wraps a mount's handler with the Basic-Auth gate.
//
// Authenticate at the route, like CalDAV and WebDAV. Left to the backend, a
// bad credential surfaces as a bare error that go-webdav turns into a 500 with
// no WWW-Authenticate — clients read that as a server fault and never
// re-prompt. The request cache also means one bcrypt verification per
// request, not per backend call (a single PROPFIND drives several).
func authenticated(app core.App, handler http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, _, ok := r.BasicAuth(); !ok {
			davauth.Challenge(w, basicRealm)
			return
		}
		if davauth.TooManyFailures(app, r) {
			http.Error(w, "Too many failed attempts", http.StatusTooManyRequests)
			return
		}
		r = davauth.WithRequestCache(r)
		if _, err := davauth.Authenticate(app, r); err != nil {
			davauth.NoteFailure(app, r)
			davauth.Challenge(w, basicRealm)
			return
		}
		davauth.NoteSuccess(app, r)
		ctx := context.WithValue(r.Context(), httpRequestKey, r)
		handler.ServeHTTP(w, r.WithContext(ctx))
	}
}

// Prefixes returns the URL path prefixes HandlerFor serves for the sources
// (each Prefix and Alias, plus the discovery path), so a server that mounts
// HandlerFor can send them to the CardDAV handler and everything else to its
// own mux.
func Prefixes(sources []Source) []string {
	out := make([]string, 0, len(sources)+1)
	if len(sources) > 0 {
		out = append(out, wellKnownCardDAV)
	}
	for _, src := range sources {
		for _, mount := range src.mounts() {
			out = append(out, mount.Prefix)
		}
	}
	return out
}

// HasPrefix reports whether reqPath belongs to one of the sources' handlers.
func HasPrefix(sources []Source, reqPath string) bool {
	if len(sources) > 0 && reqPath == wellKnownCardDAV {
		return true
	}
	for _, src := range sources {
		for _, mount := range src.mounts() {
			if reqPath == mount.Prefix || strings.HasPrefix(reqPath, mount.Prefix+"/") {
				return true
			}
		}
	}
	return false
}
