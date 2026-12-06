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

// Register mounts the CardDAV routes on serve for the single-org app, backed by
// the given sources. Uses singleOrgScope: the process is one org, each user sees
// one book of the contacts they own. A no-op when no sources are registered. Core
// already installs the CORS bypass for these paths, so this only adds the
// protocol handler + Basic-Auth challenge + .well-known redirect.
// carddavPrefix is where the CardDAV tree mounts: /contacts, the path someone
// types when adding the account by hand. Clients that auto-discover reach it
// through /.well-known/carddav (RFC 6764 fixes THAT path, not this one), which
// redirects here.
//
// Fixed rather than per-source — nothing has needed it to vary — but it still
// goes through davprefix so another package cannot claim it.
const carddavPrefix = "/contacts"

// wellKnownCardDAV is the RFC 6764 discovery alias. Clients probe this exact
// path, so it is fixed no matter where the tree mounts.
const wellKnownCardDAV = "/.well-known/carddav"

// Errors when the prefix is already claimed by another package — see
// davprefix. CardDAV's prefix is fixed (see carddavPrefix), so it claims to
// keep anything else from mounting there, not because it could vary.
func Register(app *pocketbase.PocketBase, sources []Source) error {
	if len(sources) == 0 {
		return nil
	}

	if err := davprefix.ForApp(app).Claim(sources[0].Slug, carddavPrefix); err != nil {
		return err
	}

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		backend := &Backend{app: app, sources: sources, scope: singleOrgScope{bookSegment: "default"}}
		handler := carddav.Handler{Backend: backend, Prefix: carddavPrefix}

		serve := func(re *core.RequestEvent) error {
			if _, _, ok := re.Request.BasicAuth(); !ok {
				davauth.Challenge(re.Response, basicRealm)
				return nil
			}
			if davauth.TooManyFailures(app, re.Request) {
				http.Error(re.Response, "Too many failed attempts", http.StatusTooManyRequests)
				return nil
			}
			// Authenticate at the route, like CalDAV and WebDAV. Left to the
			// backend, a bad credential surfaces as a bare error that go-webdav
			// turns into a 500 with no WWW-Authenticate — clients read that as
			// a server fault and never re-prompt. The request cache also means
			// one bcrypt verification per request, not per backend call (a
			// single PROPFIND drives several).
			r := davauth.WithRequestCache(re.Request)
			if _, err := davauth.Authenticate(app, r); err != nil {
				davauth.NoteFailure(app, r)
				davauth.Challenge(re.Response, basicRealm)
				return nil
			}
			davauth.NoteSuccess(app, r)
			ctx := context.WithValue(r.Context(), httpRequestKey, r)
			handler.ServeHTTP(re.Response, r.WithContext(ctx))
			return nil
		}

		e.Router.Any(carddavPrefix+"/{path...}", serve)
		e.Router.Any(carddavPrefix, serve)
		e.Router.Any(wellKnownCardDAV, func(re *core.RequestEvent) error {
			http.Redirect(re.Response, re.Request, carddavPrefix+"/", http.StatusMovedPermanently)
			return nil
		})

		return e.Next()
	})

	return nil
}

// HandlerFor builds a standalone CardDAV http.Handler for ONE org, backed by that
// org's app, using singleOrgScope (the whole DB is the org — the one-org-per-
// process model). The returned handler covers carddavPrefix, carddavPrefix/*
// (the fixed mount path defined above), and /.well-known/carddav, applying the
// Basic-Auth challenge itself. Returns nil
// when no sources are given (nothing to serve).
//
// The app is taken as core.App — the minimal interface the backend actually
// needs (record Save/Delete/find are all core.App methods). That lets any host
// drive it without holding a concrete *pocketbase.PocketBase.
//
// Under per-org process isolation this runs INSIDE the org's own process,
// which mounts these routes on its own router from the sources it is given. The reverse proxy in front has no org app
// object to compose against — it only forwards to the org's socket.
func HandlerFor(app core.App, sources []Source) http.Handler {
	if len(sources) == 0 {
		return nil
	}
	backend := &Backend{app: app, sources: sources, scope: singleOrgScope{bookSegment: "default"}}
	dav := carddav.Handler{Backend: backend, Prefix: carddavPrefix}

	mux := http.NewServeMux()
	mux.HandleFunc(wellKnownCardDAV, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, carddavPrefix+"/", http.StatusMovedPermanently)
	})
	serve := func(w http.ResponseWriter, r *http.Request) {
		if _, _, ok := r.BasicAuth(); !ok {
			davauth.Challenge(w, basicRealm)
			return
		}
		if davauth.TooManyFailures(app, r) {
			http.Error(w, "Too many failed attempts", http.StatusTooManyRequests)
			return
		}
		// See Register: authenticate at the route so a bad credential is a 401
		// with a challenge, not a backend error go-webdav reports as 500; the
		// cache keeps it to one verification per request.
		r = davauth.WithRequestCache(r)
		if _, err := davauth.Authenticate(app, r); err != nil {
			davauth.NoteFailure(app, r)
			davauth.Challenge(w, basicRealm)
			return
		}
		davauth.NoteSuccess(app, r)
		ctx := context.WithValue(r.Context(), httpRequestKey, r)
		dav.ServeHTTP(w, r.WithContext(ctx))
	}
	mux.HandleFunc(carddavPrefix, serve)
	mux.HandleFunc(carddavPrefix+"/", serve)
	return mux
}

// Prefixes returns the URL path prefixes HandlerFor serves, so a composing router
// can route them to the CardDAV handler and everything else to the stock mux.
func Prefixes() []string {
	return []string{carddavPrefix, wellKnownCardDAV}
}

// HasPrefix reports whether reqPath belongs to the CardDAV handler.
func HasPrefix(reqPath string) bool {
	return reqPath == carddavPrefix ||
		strings.HasPrefix(reqPath, carddavPrefix+"/") ||
		reqPath == wellKnownCardDAV
}
