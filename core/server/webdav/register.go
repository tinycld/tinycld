package webdav

import (
	"context"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"golang.org/x/net/webdav"

	"tinycld.org/core/davauth"
	"tinycld.org/core/davprefix"
)

const basicRealm = "TinyCld WebDAV"

// Register mounts the WebDAV routes for each source on the single-app router,
// and — when host is non-nil — installs the `webdavHook` binding so package TS
// can register handlers against the five interception points. A no-op when no
// sources are given. Each source is mounted at its Prefix and at each of its
// Aliases. Core's CORS bypass covers every prefix claimed here, so this adds
// only the protocol handler, the Basic-Auth challenge, and the .well-known
// redirect.
//
// Pass coreserver.WebDAVHostBindings(app) as host to enable TS hooks; pass the
// zero value to run pure Go.
//
// Returns the built FileSystems in source order, one per source (its Prefix
// mount; the alias mounts share its hooks).
func Register(app *pocketbase.PocketBase, sources []Source, host HostBindings) ([]*FileSystem, error) {
	if len(sources) == 0 {
		return nil, nil
	}

	prefixes := davprefix.ForApp(app)
	filesystems := make([]*FileSystem, 0, len(sources))
	var mounted []Source
	var handlers []*webdav.Handler

	for _, src := range sources {
		var hooks TSHooks
		if host.Point != nil {
			// Once per source: an alias shares the hook points.
			hooks = RegisterTSHooks(host, src)
		}
		locks := webdav.NewMemLS()
		for i, mount := range src.mounts() {
			if err := prefixes.Claim(mount.Slug, mount.Prefix); err != nil {
				return nil, err
			}
			fs, err := NewFileSystem(app, mount)
			if err != nil {
				return nil, err
			}
			if host.Point != nil {
				fs.SetTSHooks(hooks)
			}
			if i == 0 {
				filesystems = append(filesystems, fs)
			}
			mounted = append(mounted, mount)
			handlers = append(handlers, newDAVHandler(fs, newMountLocks(locks, mount.Prefix, src.Prefix)))
		}
	}

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		for i, src := range mounted {
			handler := handlers[i]

			serve := func(re *core.RequestEvent) error {
				// Refuse before spending bcrypt: the point of the limit is to
				// stop an attacker making the server do the expensive part.
				if davauth.TooManyFailures(app, re.Request) {
					http.Error(re.Response, "Too many failed attempts", http.StatusTooManyRequests)
					return nil
				}
				user, err := davauth.Authenticate(app, re.Request)
				if err != nil {
					davauth.NoteFailure(app, re.Request)
					davauth.Challenge(re.Response, basicRealm)
					return nil
				}
				davauth.NoteSuccess(app, re.Request)
				// Auth once per request; FileSystem methods read the user off
				// the context rather than re-verifying per call.
				ctx := context.WithValue(re.Request.Context(), userKey, user)
				handler.ServeHTTP(re.Response, re.Request.WithContext(ctx))
				return nil
			}

			e.Router.Any(src.Prefix+"/{path...}", serve)
			e.Router.Any(src.Prefix, serve)
		}

		// One alias for the protocol, pointing at the first source. Registering
		// it per source would bind the same route repeatedly.
		wellKnownTarget := sources[0].Prefix + "/"
		e.Router.Any(wellKnownPath, func(re *core.RequestEvent) error {
			http.Redirect(re.Response, re.Request, wellKnownTarget, http.StatusMovedPermanently)
			return nil
		})

		return e.Next()
	})

	return filesystems, nil
}

// HandlerFor builds a standalone WebDAV http.Handler for the given sources,
// backed by one app. The returned handler covers each source's prefix plus its
// .well-known alias, applying the Basic-Auth challenge itself. Returns nil when
// no sources are given.
//
// The app is taken as core.App — the minimal interface the filesystem actually
// needs — so any host can drive it without holding a concrete
// *pocketbase.PocketBase. Under per-org process isolation this runs INSIDE
// the org's own process, which mounts these routes on its own router from the
// source list the composing server materialized.
func HandlerFor(app core.App, sources []Source, host HostBindings) (http.Handler, []*FileSystem, error) {
	if len(sources) == 0 {
		return nil, nil, nil
	}

	mux := http.NewServeMux()
	filesystems := make([]*FileSystem, 0, len(sources))

	for _, src := range sources {
		var hooks TSHooks
		if host.Point != nil {
			hooks = RegisterTSHooks(host, src)
		}
		locks := webdav.NewMemLS()
		for i, mount := range src.mounts() {
			fs, err := NewFileSystem(app, mount)
			if err != nil {
				return nil, nil, err
			}
			if host.Point != nil {
				fs.SetTSHooks(hooks)
			}
			if i == 0 {
				filesystems = append(filesystems, fs)
			}

			handler := newDAVHandler(fs, newMountLocks(locks, mount.Prefix, src.Prefix))
			serve := func(w http.ResponseWriter, r *http.Request) {
				// See Register: refuse before spending bcrypt on an attacker.
				if davauth.TooManyFailures(app, r) {
					http.Error(w, "Too many failed attempts", http.StatusTooManyRequests)
					return
				}
				user, err := davauth.Authenticate(app, r)
				if err != nil {
					davauth.NoteFailure(app, r)
					davauth.Challenge(w, basicRealm)
					return
				}
				davauth.NoteSuccess(app, r)
				ctx := context.WithValue(r.Context(), userKey, user)
				handler.ServeHTTP(w, r.WithContext(ctx))
			}

			mux.HandleFunc(mount.Prefix, serve)
			mux.HandleFunc(mount.Prefix+"/", serve)
		}
	}

	// Once, not per source: http.ServeMux panics on a duplicate pattern.
	wellKnownTarget := sources[0].Prefix + "/"
	mux.HandleFunc(wellKnownPath, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, wellKnownTarget, http.StatusMovedPermanently)
	})

	return mux, filesystems, nil
}

// newDAVHandler wraps a FileSystem in the x/net/webdav handler.
//
// The lock system is load-bearing: an in-memory one (webdav.NewMemLS) is what
// advertises DAV class 2, and macOS Finder mounts a class-1-only share
// read-only. A source's mounts share one, through newMountLocks, so a lock
// taken at one path holds at the others.
func newDAVHandler(fs *FileSystem, locks webdav.LockSystem) *webdav.Handler {
	return &webdav.Handler{
		FileSystem: fs,
		LockSystem: locks,
		Logger: func(r *http.Request, err error) {
			if err != nil {
				davLog.DebugContext(r.Context(), "request failed",
					"slug", fs.src.Slug,
					"method", r.Method,
					"path", r.URL.Path,
					"err", err)
			}
		},
	}
}

// wellKnownPath is the RFC 5785 alias clients probe for service discovery.
//
// The name is the PROTOCOL, not the mount prefix: a client looking for a WebDAV
// share requests /.well-known/webdav regardless of where the tree is mounted.
// Deriving it from the prefix (yielding /.well-known/files) would leave the path
// every client actually asks for unserved.
//
// It follows that with multiple sources the alias can only point at one of them;
// the first registered wins, and the rest are reachable at their own prefixes.
const wellKnownPath = "/.well-known/webdav"

// Prefixes returns the URL path prefixes the sources serve, so a composing
// router can split them out from the stock mux.
func Prefixes(sources []Source) []string {
	out := make([]string, 0, len(sources)+1)
	if len(sources) > 0 {
		out = append(out, wellKnownPath)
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
	if len(sources) > 0 && reqPath == wellKnownPath {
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
