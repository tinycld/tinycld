//go:build !embedded

// The tag: this file is the SELF-HOSTED entry point, and a build that supplies
// its own `main` (one composed by a supervisor, which links this package for
// its generated registrar) selects that one instead by building with -tags
// embedded. Nothing in this repo defines the other side — deliberately: a
// self-hoster builds the default and gets a single-org binary with no flag to
// remember.

package main

import (
	"log"
	"os"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"github.com/getsentry/sentry-go"

	"tinycld.org/core/coreserver"
	"tinycld.org/core/listeners"
	"tinycld.org/core/reports"
	"tinycld.org/core/supervise"
)

// defaultHTTPAddr is the loopback address `serve` uses when no --http flag
// and no domain args are given. It matches the container's plain-HTTP port
// (7090). `pnpm run dev` does not use it: scripts/dev.ts passes
// --http 127.0.0.1:7101 and its own proxy listens on 7100.
const defaultHTTPAddr = "127.0.0.1:7090"

// defaultStandaloneDataDir is where the single-binary build keeps its state
// when no --dir is given. It is relative to the working directory (not the
// binary's own dir) so a downloaded binary does not write into wherever the
// user happened to leave it.
const defaultStandaloneDataDir = "./tinycld-data/pb_data"

// main composes the tinycld app server: load env, build the shared core
// server via coreserver.Register (which initializes Sentry), then start
// PocketBase.
//
// registerPackageExtensions is generator output (scripts/generate.ts, via
// scripts/gen-server.ts → server/package_extensions.go). It's declared in this same package so we
// can hand it to coreserver.Options.RegisterExtras without a cross-package
// generated-import dance.
func main() {
	coreserver.LoadEnvFile()

	// `supervise` holds the public ports and runs `serve` children; it must
	// never open the database, so it branches off before PocketBase exists.
	// Only the first argument selects it: HasSubcommand would also match a
	// later positional argument such as a domain list entry.
	if len(os.Args) > 1 && os.Args[1] == "supervise" {
		os.Exit(supervise.Run(os.Args[2:], os.Getenv))
	}

	// Embedded assets are present only in the single-binary build (the
	// `embedassets` build tag). When absent every accessor returns nil and the
	// server reads from disk exactly as the container build does.
	webFS := embeddedWebFS()
	standalone := webFS != nil

	if standalone {
		// PocketBase owns --dir (its data directory), so standalone mode adds no
		// competing location flag. Core's own state helpers key off
		// TINYCLD_STATE_DIR instead, so derive it from --dir to keep releases
		// and builds beside the database rather than beside the binary.
		dataDir := coreserver.FlagValue(os.Args[1:], "--dir")
		if dataDir == "" {
			dataDir = defaultStandaloneDataDir
			// Only for an actual command: appending --dir to a bare --help or
			// --version makes cobra read the path as a stray positional.
			if coreserver.ShouldInjectDataDir(os.Args[1:]) {
				os.Args = append(os.Args, "--dir", dataDir)
			}
		}
		if err := os.Setenv("TINYCLD_STATE_DIR", coreserver.StandaloneStateDir(dataDir)); err != nil {
			log.Fatal(err)
		}
	}

	// Default --http to defaultHTTPAddr when running `serve` without an
	// explicit address and no domain args. PocketBase's autocert needs
	// :80/:443 when domain args are present, so we don't override there.
	// PB's own default for `serve` is 127.0.0.1:8090 — we override to 7090,
	// the container's plain-HTTP port. Injecting through os.Args
	// (rather than registering a flag default) keeps PB's flag schema
	// untouched and lets explicit `--http :8090` overrides still work.
	if coreserver.HasSubcommand("serve") && !coreserver.HasFlag("--http") && !coreserver.HasDomainArgs() {
		os.Args = append(os.Args, "--http", defaultHTTPAddr)
	}

	// sentry.Init is called inside coreserver.Register so any app composing
	// the core server (this app, web, future apps) gets Sentry for free.
	// Flushing on process exit must stay in main — `defer` only fires when
	// main returns.
	defer sentry.Flush(2 * time.Second)

	app := pocketbase.New()
	coreserver.Register(app, coreserver.Options{
		PublicDir:    coreserver.DefaultPublicDir(),
		WebsiteDir:   coreserver.DefaultWebsiteDir(),
		ReleasesDir:  coreserver.DefaultReleasesDir(),
		FallbackFile: "app.html",
		TypesDir:     coreserver.DefaultTypesDir(),
		BinaryName:   "tinycld",
		// An embedded FS cannot be watched, and a standalone build has nowhere
		// to write generated migrations. Under a supervisor the watcher's
		// app.Restart() would exec a new process image in place of this one,
		// which leaves the supervisor's protocol (ready, restart, drain), and
		// hook files only change through a rebuild, which restarts anyway.
		HooksWatch:    !standalone && !listeners.Supervised(),
		HooksPoolSize: 15,
		Automigrate:   !standalone,
		PublicFS:      webFS,
		MigrationsFS:  embeddedMigrationsFS(),
		HooksFS:       embeddedHooksFS(),
		// Only the single-binary build carries this; elsewhere the file sits
		// beside the binary or under server/ and is read from disk.
		BundledPackagesJSON: embeddedBundledPackagesJSON(),
		FormHostsJSON:       embeddedFormHostsJSON(),
		RegisterExtras:      registerPackageExtensions,
	})

	// `export-types` regenerates pbSchema.ts + pbZodSchema.ts and exits.
	// Wired here (not inside coreserver.Register) so each app opts in —
	// the subcommand assumes an installed app with its own pb_data and
	// migrations dir, which not every coreserver consumer has.
	app.RootCmd.AddCommand(coreserver.NewExportTypesCommand(app, coreserver.DefaultTypesDir(), ""))

	// `create-owner` mints the first app account against an existing pb_data —
	// for a deployment provisioned without the setup wizard (a scripted
	// install, a restored backup, or an automated provisioner), which would
	// otherwise serve correctly but have no user who can log in.
	app.RootCmd.AddCommand(coreserver.NewCreateOwnerCommand(app))

	// `reports validate` lists the saved reports that name a source, link or
	// field the installed packages no longer register, with their owners, and
	// exits non-zero when there is one.
	app.RootCmd.AddCommand(reports.NewCommand(app))

	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}
