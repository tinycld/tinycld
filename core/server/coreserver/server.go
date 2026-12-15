package coreserver

import (
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/plugins/jsvm"
	"ganigeorgiev.com/pocketbase/pocketbase/plugins/migratecmd"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"tinycld.org/core/authidentity"
	"tinycld.org/core/automation"
	"tinycld.org/core/autoupgrade"
	"tinycld.org/core/backup"
	"tinycld.org/core/changesignal"
	"tinycld.org/core/classifier"
	_ "tinycld.org/core/classifier/fakeprovider"
	"tinycld.org/core/davprefix"
	"tinycld.org/core/forms"
	"tinycld.org/core/groups"
	"tinycld.org/core/logging"
	"tinycld.org/core/maskedviews"
	"tinycld.org/core/mfa"
	"tinycld.org/core/nativeauth"
	"tinycld.org/core/notify"
	"tinycld.org/core/oauth"
	"tinycld.org/core/offboard"
	"tinycld.org/core/passkey"
	"tinycld.org/core/pkgaccess"
	"tinycld.org/core/pkgterms"
	"tinycld.org/core/quota"
	"tinycld.org/core/readonly"
	"tinycld.org/core/realtime"
	"tinycld.org/core/reports"
	"tinycld.org/core/search"
	"tinycld.org/core/sharelink"
	"tinycld.org/core/sharequota"
	"tinycld.org/core/webforms"
	"tinycld.org/core/webhookin"
)

// srvLog is the package-wide structured logger for coreserver. Named srvLog
// rather than the usual "log" because coreserver is one package spanning many
// files, several of which (this one included, for the log.Fatalf below) still
// import stdlib "log" — a package-level "log" identifier would shadow/collide
// with that import everywhere in the package, not just here.
var srvLog = logging.ForPackage("coreserver")

// Options configure the core server's registered plugins, flags, and wiring.
// A runnable `main` package builds this struct and calls Register(app, opts).
type Options struct {
	// HTTP server
	PublicDir    string
	FallbackFile string

	// WebsiteDir is the marketing website's static root, served BEFORE PublicDir
	// and the SPA fallback. Kept separate from PublicDir so the app's web export
	// (which bundles PublicDir) can't absorb the site. Empty disables it (dev /
	// com mode); org-mode deploys point it at the built Astro site.
	WebsiteDir string

	// ReleasesDir is the directory containing per-deploy web bundle state.
	// On a deployed image it lives on the persistent volume and contains:
	//   - <id>/             one dir per retained release, holding app.html
	//                       + release-id.txt
	//   - current           symlink → <id> for the active release
	//   - _static/          cross-release asset pool (filled by entrypoint)
	// Used by the asset-pool handlers, /api/version, and the SPA fallback.
	// When empty or missing on disk the server falls back to the legacy
	// single-PublicDir behavior used in dev.
	ReleasesDir string

	// Schema generation
	TypesDir string

	// JS hooks / migrations plugins
	HooksDir      string
	HooksWatch    bool
	HooksPoolSize int
	MigrationsDir string
	Automigrate   bool

	// PublicFS / MigrationsFS / HooksFS supply embedded assets for
	// single-binary builds. Each is nil for path-based deployments, which keeps
	// the container and managed-deployment paths on their existing behavior.
	PublicFS     fs.FS
	MigrationsFS fs.FS
	HooksFS      fs.FS
	// BundledPackagesJSON is the single-binary build's copy of
	// bundled-packages.json, read when no copy is found on disk. Nil for
	// path-based deployments.
	BundledPackagesJSON []byte
	// FormHostsJSON is the single-binary build's copy of form_hosts.json,
	// read when no copy is found on disk. Nil for path-based deployments.
	FormHostsJSON []byte

	// BinaryName is the file name of the running app binary (without
	// directory). Used by package install/upgrade flows to locate the
	// existing binary for migrate-and-swap operations. Defaults to
	// `filepath.Base(os.Args[0])` when empty.
	BinaryName string

	// RegisterExtras is called after core's own registrations. Use it to inject
	// code that lives outside this package — in particular, the generator's
	// `registerPackageExtensions(app)` which wires sibling package servers.
	RegisterExtras func(app *pocketbase.PocketBase)

	// QuotaSources are the storage-bearing collections whose bytes count
	// toward the deployment's ceilings, materialized from each package's
	// manifest `quota` block.
	//
	// Core binds the enforcement hooks rather than the feature, so the limit
	// holds on every write path and in a per-org process (which links no
	// feature package). Empty disables enforcement.
	QuotaSources []quota.Source

	// QuotaLimits resolves the ceilings. Defaults to quota.SettingsLimits,
	// which reads the `settings` collection — correct for a single-org
	// deployment. A managed deployment passes a resolver whose org ceiling comes
	// from its supervisor's runtime config instead, so the org cannot raise the
	// ceiling set for it.
	QuotaLimits quota.LimitsFunc
}

// binaryName holds the resolved app binary name (set by Register()).
// Package-internal helpers in pkg_install.go and pkg_go_build.go read it to
// locate the running binary on disk. Default `tinycld` matches the original
// app; production callers should set Options.BinaryName.
var binaryName = "tinycld"

// Register configures a pocketbase.PocketBase app with all of core's
// server-side behavior: jsvm, migratecmd, notifications, invites, audit,
// package management, setup bootstrap, account deletion, schema generation,
// and static file serving.
//
// Callers provide the `app` (so they can build it with their own Sentry/env
// setup) and Options. Run `app.Start()` after this returns.
func Register(app *pocketbase.PocketBase, opts Options) {
	if opts.BinaryName != "" {
		binaryName = opts.BinaryName
	} else if len(os.Args) > 0 {
		// Fall back to the running executable's basename. Strips ".test"
		// in test contexts so package-install code paths still see a
		// production-shaped name (purely cosmetic).
		base := filepath.Base(os.Args[0])
		if base != "" && base != "." && base != "/" {
			binaryName = base
		}
	}

	// A standalone process runs this one app, so a record logged with no app
	// in its ctx (startup, tickers, a call site with no ctx) belongs to it:
	// it lands in this app's _logs, and the process Sentry hub is this app's
	// hub. First, so no record and no hub lookup comes before it. A process
	// that holds many apps does not call Register and names no default app.
	logging.SetDefaultApp(app)
	registerFlags(app, &opts)

	// Parse CLI args so flag-backed fields are populated before we register
	// plugins that read them (jsvm, migratecmd).
	_ = app.RootCmd.ParseFlags(os.Args[1:])

	// Before anything can start pnpm: the env this sets does not survive a
	// restart, and pnpm also runs outside a rebuild.
	logf := func(format string, args ...any) { srvLog.Info(fmt.Sprintf(format, args...)) }
	if err := useWritableCorepackHome(logf); err != nil {
		srvLog.Warn("could not move corepack to a writable home; pnpm cannot fetch a new pin", "err", err)
	}

	RegisterSharedEarly(app)

	// Feature packages register BEFORE jsvm, and the order is load-bearing:
	// jsvm.Register executes the hook files synchronously (its registerHooks
	// call, not deferred to OnBootstrap), so any `$`-binding or loader binding
	// a package contributes has to exist by then. Registering features after
	// this point would leave their hook files calling undefined globals —
	// `webdavHook is not defined` at boot.
	//
	// Nothing here mounts routes directly; features bind OnServe, which fires
	// later, so moving this earlier does not change route ordering.
	if opts.RegisterExtras != nil {
		opts.RegisterExtras(app)
	}

	// Storage ceilings. Bound by core, not by the feature that owns the data,
	// so no write path and no host can skip them.
	quotaLimits := opts.QuotaLimits
	if quotaLimits == nil {
		quotaLimits = quota.SettingsLimits
	}
	// Explicit sources win; otherwise take whatever the installed packages
	// declared during RegisterExtras above.
	quotaSources := opts.QuotaSources
	if len(quotaSources) == 0 {
		quotaSources = quota.RegisteredSources()
	}
	if err := quota.Register(app, quotaSources, quotaLimits); err != nil {
		log.Fatalf("coreserver: quota config: %v", err)
	}

	// Per-link download ceilings on publicly served files. Bound here for the
	// same reason as the storage ceilings above, and after RegisterExtras for
	// the same reason too: a package declares what to meter while it
	// registers, so there is nothing to bind until it has.
	//
	// Nobody claims the ceilings in a standalone deployment, so this binds
	// meters that resolve to unlimited and refuse nothing. It still binds
	// them: the counters they keep are what a deployment reads to see how a
	// link is being used, whether or not a ceiling ever applies.
	sharequota.BindMeters(app)

	embeddedBundledPackages = opts.BundledPackagesJSON
	embeddedFormHosts = opts.FormHostsJSON

	jsvm.MustRegister(app, jsvm.Config{
		MigrationsDir: opts.MigrationsDir,
		HooksDir:      opts.HooksDir,
		// Non-nil only in a single-binary build, where the loaders read the
		// embedded sources instead of the dirs above.
		MigrationsFS:  opts.MigrationsFS,
		HooksFS:       opts.HooksFS,
		HooksWatch:    opts.HooksWatch,
		HooksPoolSize: opts.HooksPoolSize,
		// Install core's native $-bindings on every VM (hook + callback pools).
		// Binders are registered by core sub-packages (fts, carddav, …) and by
		// feature packages via RegisterJSVMBinder; see jsvm_binds.go.
		OnInit: BuildJsvmOnInit(app),
		// Install the loader-only bindings that REGISTER package TS handlers
		// against a Go→TS hook point (e.g. webdavHook). These must run once,
		// not once per pooled VM, so they ride OnLoaderInit rather than
		// OnInit; see ts_hooks.go.
		OnLoaderInit: BuildJsvmOnLoaderInit(app),
	})

	// A single-binary build has no writable migrations dir, and `migrate
	// create` / `migrate collections` are dev-time authoring commands with
	// nowhere to write. Applying migrations does not depend on this: that runs
	// off the app's own migrations list (core.OwnAppMigrations), which jsvm
	// populates above.
	if opts.MigrationsFS == nil {
		migratecmd.MustRegister(app, app.RootCmd, migratecmd.Config{
			TemplateLang: migratecmd.TemplateLangJS,
			Automigrate:  opts.Automigrate,
			Dir:          opts.MigrationsDir,
		})
	}

	RegisterSharedCore(app)

	// ---- Host-only registrations ----
	// Everything below runs ONLY in the single-org app, never in an org's
	// process on a managed deployment. Each entry needs a reason such a
	// process must not have it, and a matching entry in the hostOnlyHookDiff
	// allowlist in composition_parity_test.go — the parity test fails on an
	// unexplained divergence between the two compositions.

	// Package install/upgrade swaps the running binary and invokes the Go
	// toolchain. On a managed deployment the SUPERVISOR owns deploys
	// (re-materialize + evict); an org process that could rebuild or restart
	// itself would escape that supervision.
	// A single-binary build cannot rebuild itself, so it does not expose this
	// API at all; self-hosters upgrade by downloading a new binary.
	if opts.supportsSelfRebuild() {
		RegisterPackageInstallEndpoints(app)
		// Only a deployment with a toolchain can rebuild itself onto an
		// archive's package set. Without this the restore refuses a mismatch
		// instead, which is the right answer for a binary that cannot change
		// what it carries.
		RegisterBackupSelfRebuild(app)
		// A deployment that can rebuild itself also schedules its own updates.
		// SetDelegate binds no hook, so the composition parity test is
		// unaffected.
		autoupgrade.SetDelegate(app, newLocalScheduler(app))
	}

	// Serving on a supervisor's listeners, reporting ready and draining on
	// request. A composition layered on top owns its own process lifecycle and
	// listeners, so this is not shared. Binds nothing unless a supervisor
	// started this process, so it changes no hook count.
	registerSupervised(app)
	// The listener is this composition's own. Binds on macOS only, the one
	// platform with the error, so OnServe has one more handler there.
	registerWriteRetry(app)

	// Which deployment shape wrote an archive is recorded in every manifest, so
	// a restore can tell what it is reading before it starts. Set in Register
	// rather than the shared pair: it names the shape of THIS composition, and a
	// composition layered on top names its own.
	if opts.supportsSelfRebuild() {
		backup.SetSource("docker")
	} else {
		backup.SetSource("standalone")
	}
	// Admin-console panel endpoint. On a managed deployment push keys will
	// arrive via the org's system_settings (provisioned by the supervisor), not
	// a self-serve panel.
	RegisterVapidAdminEndpoints(app)
	// OTA bundles are served from the host's build archive; an org dir has no
	// build archive. OTA delivery on a managed deployment is a separate open
	// question.
	RegisterAppUpdateEndpoints(app)
	// CLI binaries are served from this deployment's own activated build dir
	// (cli-dist/ next to the server binary). A composition booted from a build
	// artifact serves that artifact's copy instead, via
	// RegisterCliDownloadEndpointsWith.
	RegisterCliDownloadEndpoints(app)
	// First-run installer + TINYCLD_PUBLIC_URL sync. A managed deployment
	// needs neither: its supervisor provisions the org (migrations apply inside
	// the org process's own first spawn), serve-org nils the installer, and
	// AppURL is adopted from the supervisor-materialized .runtime/app.json.
	RegisterSetupBootstrap(app)
	// Marketing-site demo machinery (shared demo user, nightly reset cron).
	// Demos run on the single-org deployment, never inside an org on a managed
	// deployment.
	RegisterDemoStart(app)
	RegisterDemoLead(app)
	RegisterDemoReset(app)

	// Regenerates TypeScript schema files into the developer workspace on
	// collection edits. An org process on a managed deployment has no
	// workspace and no TypesDir.
	registerSchemaHooks(app, opts.TypesDir)

	// Feature Go (CardDAV, full-text search, audit registration) is contributed by
	// each package's own server module via Options.RegisterExtras — not wired here.
	// Core provides the reusable helpers those servers call (tinycld.org/core/audit,
	// the RegisterJSVMBinder/$-binding seam); it links no feature package itself.

	// Static/SPA serving is host-shaped (releases dir, asset pool, website).
	// Static serving on a managed deployment is separate open work: the
	// supervisor materializes pb_public but nothing serves it yet.
	registerStaticServe(app, opts)

	// Old build dirs live on this deployment's own volume; an org process on a
	// managed deployment has no builds/ dir or current link.
	registerStartupBuildPrune(app)
}

// registerSharedMiddleware binds the router middleware every composition
// shares, in the order that matters: read-only first, so a write refused
// during a pause never reaches Sentry's 5xx capture; then Sentry, which must
// see every other request.
func registerSharedMiddleware(app core.App) {
	readonly.Register(app)
	registerSentryMiddlewareCore(app)
}

// RegisterSharedEarly holds the registrations that must precede everything
// else that binds OnServe, in BOTH compositions: Sentry's router middleware
// only applies to routes registered after it, and SystemConfig must be
// loading before any subsystem that reads it (mailer, push, Sentry init).
//
// SHARED COMPOSITION CONTRACT: this function and RegisterSharedCore are the
// single source of truth for what EVERY composition of this server runs.
// Register adds the self-host tail below; a composition layered on top (one
// that supplies its own runtime wiring — see embedded.go) calls these two plus
// its own middle.
//
// A new registration goes in one of these two unless it genuinely must not run
// everywhere — in which case it goes in Register's own tail WITH a reason
// comment AND a matching entry in composition_parity_test.go's allowlist.
// That test is a tripwire for a real, proven privilege escalation: a
// hand-rolled second composition drifted from this one, silently missed the
// users field guard, and let any member PATCH their own role to owner. The
// other arm of the comparison lives outside this repo, so the golden counts
// here are what fires when a change is MADE.
func RegisterSharedEarly(app *pocketbase.PocketBase) {
	// Install the process-wide log handler once PocketBase has bootstrapped.
	// The handler holds no app: it writes each record to the _logs table of
	// the app named in the record's ctx (logging.WithApp), so every app in
	// the process shares the one handler and none of them owns it. Until an
	// app's bootstrap opens its own logger, app.Logger() is slog.Default(),
	// and the handler skips that app's _logs rather than writing into itself.
	//
	// Anything logged before this hook runs (e.g. registerFlags, jsvm and
	// migratecmd setup) goes to Go's default slog handler (stderr). Those
	// calls have no _logs table to reach yet regardless.

	// Bound before the logger's hook, because its first step runs before the
	// database is opened: a restore that staged data before the last restart
	// swaps it in here, by renaming pb_data as a whole. After bootstrap the same
	// hook finalizes that restore and closes rows a dead process left running.
	// Shared: an operator's claim on a copy of their own data does not depend on
	// who runs the deployment.
	RegisterBackupBoot(app)

	app.OnBootstrap().BindFunc(func(e *core.BootstrapEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		logging.Install()
		return nil
	})

	// Read-only mode, then Sentry: see registerSharedMiddleware.
	registerSharedMiddleware(app)

	// Large files: no whole-request timer on the server. Shared because a
	// hosted org runs apis.Serve too, behind a router that sets none.
	RegisterTransferTimeouts(app)

	// System-wide settings (Sentry/web-push/mail creds). Loads the
	// system_settings collection into the in-memory SystemConfig once the DB is
	// ready and keeps it in sync on edits, so subsystems read current values
	// without env vars and stateful ones (Sentry) re-init on change. On a
	// managed deployment this reads the org's own DB, so creds are per-org —
	// UNLESS a supervising composition claimed the syscfg seam first, in which
	// case those values are the operator's and this deployment's writes to
	// them are refused. Shared (not Register's tail) because the refusal
	// matters most on a managed deployment: it is the composition that has an
	// operator.
	RegisterSystemConfig(app)

	// Seat limit hooks on users. Shared and early: they are record hooks, which
	// must precede jsvm, and every composition enforces the same rule. The
	// limit is unlimited unless the deployment sets max_users or a supervising
	// composition claims it (quota.SetSeatLimit).
	quota.BindSeats(app)
}

// RegisterSharedCore is the bulk of the shared composition: everything both
// the single-org app and an org process on a managed deployment register
// after their respective engine plugins (quota, jsvm) are in place. See the
// contract note on RegisterSharedEarly. Order within this list is preserved
// from the original single-org composition; the users hooks in particular
// bind in guard → demo-audit → disabled order.
func RegisterSharedCore(app *pocketbase.PocketBase) {
	RegisterPkgEnableHook(app)
	// Every composition that serves the record API needs the batch API on.
	RegisterBatchSettings(app)
	// Automatic package updates: the write guard, the policy hook and the
	// status route are the same everywhere; the Delegate behind them is not.
	RegisterAutoUpgrade(app)
	notify.Register(app)
	notify.RegisterCommentMentionHooks(app)
	// Teach the realtime broker how to verify anonymous share-session
	// tokens so calc/text editable share links can open a WS without a
	// PB account. Adapts sharelink.VerifySession to the broker's
	// ShareClaims shape (the broker stays decoupled from drive's feature).
	realtime.SetShareSessionResolver(app, func(a core.App, token string) (realtime.ShareClaims, error) {
		claims, err := sharelink.VerifySession(a, token)
		if err != nil {
			return realtime.ShareClaims{}, err
		}
		return realtime.ShareClaims{
			ShareToken:  claims.ShareToken,
			AnonID:      claims.AnonID,
			DisplayName: claims.DisplayName,
			Role:        claims.Role,
			ItemID:      claims.ItemID,
		}, nil
	})
	realtime.Register(app, realtime.Options{})
	RegisterInviteEndpoint(app)
	RegisterInviteLinkEndpoints(app)
	RegisterOrgInfoEndpoint(app)
	RegisterOrgNameEndpoint(app)
	// The org backup API. Shared for the same reason as the boot hook above.
	RegisterBackupEndpoints(app)
	RegisterBackupRepository(app)
	// Per-user storage breakdown. Shared: a managed deployment's admin has the
	// same "which of my users is filling the disk" question as a self-hoster,
	// and it reports no ceiling the org could not already read.
	RegisterStorageUsageEndpoint(app)
	// Seat use against the limit, for the members screen.
	RegisterSeatsEndpoint(app)
	RegisterPasswordResetMailer(app)
	RegisterAuditHooks(app)
	RegisterAccountDelete(app)
	RegisterAppPasswords(app)
	RegisterAdminPasswordReset(app)
	RegisterAdminOffboard(app)
	offboard.Register(app)
	webhookin.RegisterRoutes(app)
	RegisterUsersFieldGuard(app)
	RegisterLastOwnerGuard(app)
	RegisterUsersDemoAuditHook(app)
	// Before the disabled guard: it reads the record this hook finds for a
	// hosted address.
	authidentity.Register(app)
	RegisterDisabledUserGuard(app)
	// The second sign-in step. Binds onto the same users auth tail as the
	// disabled guard, so a disabled account is refused before it is asked
	// for a code.
	mfa.Register(app)
	passkey.Register(app)
	nativeauth.Register(app)
	pkgaccess.Register(app)
	// Package terms: the owner's decisions, and the guard of the registry's
	// terms fields. Shared: the decision API is the same wherever it runs.
	pkgterms.Register(app)
	// Saved reports and their shares. Before groups.Register: report_shares is
	// a group grant table, and groups binds the expansion of every grant
	// table registered by then. Shared: a share reaches its readers wherever
	// the report runs.
	reports.RegisterSharing(app)
	groups.Register(app)

	// OAuth 2.1 authorization server: the device grant the tinycld CLI logs in
	// with, and authorization-code + PKCE for third-party integrations. Shared
	// (not host-only) because a managed deployment must be able to authorize a
	// CLI or an integration exactly like a self-hosted deployment.
	oauth.Register(app)

	// Federated search over every installed package. Shared for the same reason
	// as OAuth above: a managed deployment's packages are searchable exactly as a
	// self-hosted deployment's are. Sources register themselves from their own
	// package Register, so with no packages linked this serves an empty result
	// rather than failing.
	search.Register(app)

	// AI classification: the admin "verify key" route. The fake provider is
	// imported for its classifierfake-tagged init, which swaps the default
	// provider in dev and e2e builds only.
	classifier.Register(app, requireAdmin)

	// Data-free change signals (topic collection/<name>) after each committed
	// record write. Live reports and live view collections listen to them.
	// Shared: every composition serves the same live reports. Inert with no
	// subscriber; packages add views with changesignal.RegisterView.
	changesignal.Register(app)

	// The report engine: checks every registered report source at start and
	// serves POST /api/reports/run. Shared: a report reads with its reader's
	// own rules wherever it runs. Inert with no registered source.
	reports.Register(app)

	// A view collection that reads a column with a field mask would serve
	// its hidden value: refused on save and at the start of serving. The
	// report engine refuses such a source in its own CheckSources.
	maskedviews.Register(app)

	// Workflow rules engine: record-hook + scheduled dispatch, manual-run and
	// dry-run endpoints. Shared for the same reason as OAuth/search above — a
	// managed deployment's rules fire exactly as a self-hosted deployment's do.
	// Inert with no materialized defs (a workspace with no
	// automation-contributing packages), so this is a no-op call in that case.
	automation.Register(app, automation.Options{
		DefsPath: automationDefsPath(resolveServerDir()),
	})

	// Form host registry: binds the forms and host-record hooks. Inert with no
	// hosts (a workspace with no packages that host forms).
	forms.Register(app, forms.Options{
		HostsPath: formHostsPath(resolveServerDir()),
		HostsJSON: embeddedFormHosts,
	})
	webforms.Register(app)

	// Registered by core even though core serves no protocol handler itself: a
	// package's own Go server mounts its DAV tree via OnServe, under
	// /dav/<slug>, and relies on this bypass for non-browser DAV clients. See
	// shouldBypassCORS for the paths.
	registerDavCorsBypass(app)
}

// registerDavCorsBypass wraps PocketBase's default CORS middleware so that
// requests to a DAV mount (and to /dav and the DAV .well-known paths) skip
// CORS entirely.
//
// Why: the default middleware always returns 204 for OPTIONS requests
// (including non-browser DAV clients like macOS Finder that send no Origin
// header). The 204 has no DAV: or Allow: headers, so Finder concludes the
// endpoint is not a DAV server and aborts with a generic "problem connecting
// to the server" dialog. CORS is irrelevant for these protocols — clients
// are not browsers — so we let DAV requests bypass CORS and reach the
// underlying handler, which sets the correct DAV class advertisement.
func registerDavCorsBypass(app *pocketbase.PocketBase) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		for _, mw := range e.Router.Middlewares {
			if mw.Id != apis.DefaultCorsMiddlewareId {
				continue
			}
			original := mw.Func
			prefixes := davprefix.ForApp(app)
			mw.Func = func(re *core.RequestEvent) error {
				if shouldBypassCORS(prefixes, re.Request.URL.Path) {
					return re.Next()
				}
				return original(re)
			}
			break
		}
		// Bound here, beside the bypass that reads the same registry.
		e.Router.GET(davPrefixesPath, serveDavPrefixes)
		return e.Next()
	})
}

// davPrefixesPath lists every DAV prefix the DAV servers claimed, aliases
// included. The dev proxy (scripts/dev-proxy-routes.ts) reads it to route
// those paths to this server without naming any package. The paths are not
// secret: each one answers a DAV client's request with a Basic-Auth challenge.
const davPrefixesPath = "/api/dav-prefixes"

func serveDavPrefixes(re *core.RequestEvent) error {
	return re.JSON(http.StatusOK, map[string][]string{"prefixes": davprefix.ForApp(re.App).Prefixes()})
}

// shouldBypassCORS reports whether PocketBase's default CORS middleware must
// be skipped for a request.
//
// It is built for a browser talking to a JSON API: it answers OPTIONS
// preflights itself and stamps Access-Control-* headers. A DAV client is not a
// browser — Finder and Apple Calendar send OPTIONS as a real protocol question
// ("which methods and DAV classes do you support?") and need the handler's
// answer, not a preflight.
//
// Covers the protocol mounts and the .well-known discovery aliases that
// redirect to them. The aliases keep their RFC 6764 names (/.well-known/caldav,
// /.well-known/carddav) wherever the trees mount — clients probe those exact
// paths. They are not DAV mounts themselves, but a client hits them first and
// must not meet CORS there either.
//
// The mounts come from the DAV prefix registry, which every DAV server claims
// its prefixes from, so core names no package here. A package mounts under
// the reserved /dav namespace; an older bare-slug path it still answers at (an
// alias, so a client set up before the move keeps working) is claimed too.
func shouldBypassCORS(prefixes *davprefix.Registry, path string) bool {
	return prefixes.Covers(path) ||
		path == "/dav" || strings.HasPrefix(path, "/dav/") ||
		strings.HasPrefix(path, "/.well-known/caldav") ||
		strings.HasPrefix(path, "/.well-known/carddav") ||
		strings.HasPrefix(path, "/.well-known/webdav")
}

// registerFlags binds the persistent CLI flags shared by every tinycld server.
// Option fields are used as defaults; the user can override via --flag.
func registerFlags(app *pocketbase.PocketBase, opts *Options) {
	f := app.RootCmd.PersistentFlags()
	f.StringVar(&opts.HooksDir, "hooksDir", opts.HooksDir, "the directory with the JS app hooks")
	f.BoolVar(&opts.HooksWatch, "hooksWatch", opts.HooksWatch,
		"auto restart the app on pb_hooks file change; it has no effect on Windows")
	f.IntVar(&opts.HooksPoolSize, "hooksPool", opts.HooksPoolSize,
		"the total prewarm goja.Runtime instances for the JS app hooks execution")
	f.StringVar(&opts.MigrationsDir, "migrationsDir", opts.MigrationsDir,
		"the directory with the user defined migrations")
	f.BoolVar(&opts.Automigrate, "automigrate", opts.Automigrate, "enable/disable auto migrations")
	f.StringVar(&opts.PublicDir, "publicDir", opts.PublicDir, "the directory to serve static files")
	f.StringVar(&opts.WebsiteDir, "websiteDir", opts.WebsiteDir,
		"the directory with the marketing website, served before publicDir (empty disables)")
	f.StringVar(&opts.FallbackFile, "fallbackFile", opts.FallbackFile,
		"fallback to this file on missing static path for SPA routes")
	f.StringVar(&opts.ReleasesDir, "releasesDir", opts.ReleasesDir,
		"the directory containing per-release web bundle subdirectories")
	f.StringVar(&opts.TypesDir, "typesDir", opts.TypesDir,
		"the directory to write generated TypeScript schema files")
}

func registerSchemaHooks(app *pocketbase.PocketBase, typesDir string) {
	app.OnCollectionCreateRequest().BindFunc(func(e *core.CollectionRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		GenerateSchemas(e.App, typesDir)
		return nil
	})

	app.OnCollectionUpdateRequest().BindFunc(func(e *core.CollectionRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		GenerateSchemas(e.App, typesDir)
		return nil
	})

	app.OnCollectionDeleteRequest().BindFunc(func(e *core.CollectionRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		GenerateSchemas(e.App, typesDir)
		return nil
	})
}

func registerStaticServe(app core.App, opts Options) {
	registerStaticServeWith(app, opts, mailAdmins)
}

// registerStaticServeWith takes the mail path so a test can make it block.
func registerStaticServeWith(app core.App, opts Options, mail bootMailFn) {
	app.OnServe().Bind(&hook.Handler[*core.ServeEvent]{
		Func: func(e *core.ServeEvent) error {
			GenerateSchemas(e.App, opts.TypesDir)
			SyncBundledPackages(e.App)
			SeedBaseBuild(e.App)
			ReconcileRolledBackInstall(e.App)
			// The notices read what ReconcileRolledBackInstall marked, so they
			// start after it, and never in this chain (see startBootNotices).
			startBootNotices(e.App, mail)

			// Per-route asset handlers, registered before the catch-all so
			// the asset prefixes win. Both paths read from the cross-release
			// asset pool the entrypoint maintains under
			// <releasesDir>/_static/. _expo/static/ is served no-cache: its
			// filenames are NOT content hashes (see PoolAssets), so a browser
			// must revalidate before reusing a copy. /assets/ contains a few
			// stable names like app-icon.png so a short max-age applies.
			//
			// A single-binary build has no pool: its bundle is embedded. These
			// prefixes would then shadow the catch-all that CAN serve it, so
			// every script 404s while the shell still renders — the binary looks
			// healthy and boots to a blank page.
			if opts.ReleasesDir != "" && opts.PublicFS == nil {
				e.Router.GET("/_expo/static/{path...}", PoolAssets(opts.ReleasesDir, "_expo/static", "public, no-cache"))
				e.Router.GET("/assets/{path...}", PoolAssets(opts.ReleasesDir, "assets", "public, max-age=300"))
			}
			if opts.ReleasesDir != "" {
				e.Router.GET("/api/version", VersionHandler(opts.ReleasesDir))
				e.Router.GET("/api/release", ReleaseHandler(opts.ReleasesDir))
			}

			if !e.Router.HasRoute(http.MethodGet, "/{path...}") {
				switch {
				case opts.PublicFS != nil:
					// Single-binary build: the bundle is compiled in, so there
					// is no releases dir to promote a deploy into.
					e.Router.Any("/{path...}", StaticWithDynamicFallbackFS(opts.PublicFS, nil, nil, ""))
				case opts.ReleasesDir != "":
					e.Router.Any("/{path...}", StaticWithDynamicFallback(opts.PublicDir, opts.WebsiteDir, opts.ReleasesDir))
				default:
					e.Router.Any("/{path...}", StaticWithFallback(opts.PublicDir, opts.FallbackFile))
				}
			}

			return e.Next()
		},
		Priority: 999,
	})
}
