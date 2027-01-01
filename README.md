# TinyCld — app shell

> **This file describes the old stack of `main`. Do not follow it on `v1`.** Use `CLAUDE.md`, `CONVERSION.md` and `docs/v1/`.

<p align="center">
    <img src=".github/hero.jpeg" alt="TinyCld — self-hosted Workspace alternative with mail, calendar, and drive on a plug-in package SDK" />
</p>

A self-hosted workspace alternative — Expo Router on the front, PocketBase on the
back, every feature shipped as a separately-installable package. See
[tinycld.org](https://tinycld.org) for the full story.

This repo (`tinycld`) is the runnable **app shell**: branding, Expo app config
and local native modules (`expo prebuild` generates the `ios/` and `android/`
projects), deployment configs, the package generator, and all the heavy
runtime dependencies. It is the entrypoint for `pnpm run dev` and
`docker pull ghcr.io/tinycld/tinycld`.

The mobile app that connects to a self-hosted server is published on the
[App Store](https://apps.apple.com/app/tinycld/id6762420971) (iPhone/iPad) and
[Google Play](https://play.google.com/store/apps/details?id=org.tinycld.app) (Android).

`@tinycld/core` (the shared TypeScript + Go library) is **part of this repo** — nested at
`core/` (`tinycld/core/`) and imported as `@tinycld/core`. The `tinycld-pkg` CLI
(`@tinycld/package-scripts`) is nested at `package-scripts/`. Feature packages are sibling
repos. The whole tree is one pnpm workspace:

```
~/code/tinycld/
    tinycld/                 # this repo — the app shell (package "tinycld")
        core/                # @tinycld/core (shared lib; nested)
        package-scripts/     # @tinycld/package-scripts — the tinycld-pkg CLI (nested)
    mail/                    # @tinycld/mail (feature package; sibling repo)
    calendar/                # @tinycld/calendar
    contacts/                # @tinycld/contacts
    drive/                   # @tinycld/drive
    text/                    # @tinycld/text
    calc/                    # @tinycld/calc
    google-takeout-import/   # @tinycld/google-takeout-import
    boards/                  # @tinycld/boards
    books/                   # @tinycld/books
```

Everything imports core as `@tinycld/core/*` (and `tinycld.org/core` for Go); resolution
is by the pnpm `node_modules/@tinycld/core` symlink (Metro), tsconfig `paths` (typecheck),
vitest aliases (tests), and a Go `replace` directive (server).

## Getting a working tree

This repo is one member of a workspace, not a standalone clone target. Let
`@tinycld/bootstrap` assemble the workspace root and clone this `tinycld` repo
(which carries `@tinycld/core` + `@tinycld/package-scripts` nested) — it writes
`tinycld.packages.ts`, the workspace `vitest.config.ts`, the shared test stubs,
`scripts/link-members.ts` and the `.node-version` / `.go-version` pins from embedded
templates, clones each member as a sibling directory, and runs this
repo's `scripts/write-workspace-root.ts`, which writes the root `package.json`,
`pnpm-workspace.yaml` and the other coordination files:

```sh
mkdir ~/code/tinycld && cd ~/code/tinycld
npx @tinycld/bootstrap@latest --assemble-only --with mail --with contacts
pnpm install        # links members + runs the generator (postinstall)
cd tinycld && pnpm run dev
```

Full guide: <https://tinycld.org/docs/getting-started>.

To add another feature to an existing workspace, either re-run
`npx @tinycld/bootstrap@latest --assemble-only --with <slug>` (skips dirs that
already exist) or `git clone` the sibling repo by hand into the workspace root,
then `pnpm install` again.

`pnpm run dev` runs three processes in parallel: an HTTP proxy on the user-facing port
7100, the Go PocketBase server on 7101, and the Expo bundler on 7102. The proxy routes
`/api`, `/_`, and the DAV and OAuth paths (see `PB_PREFIXES` in `scripts/dev-proxy-routes.ts`)
to PB. It also routes to PB each older DAV alias path that the server lists at
`GET /api/dav-prefixes`. It routes all other requests to Expo, so the app talks to PB
same-origin.

SSL is **off by default** — the proxy serves cleartext at `http://localhost:7100`
regardless of whether the certs exist. Every dev target works over plain HTTP: the
Android emulator can't trust the mkcert cert and reaches the host over cleartext,
the iOS simulator reaches localhost over HTTP via the ATS `NSAllowsLocalNetworking`
exception, and web works over HTTP on localhost.

Use `pnpm run dev:ssl` when you specifically want TLS in dev — visit
`https://localhost:7100`. It errors if `assets/localhost.pem` +
`assets/localhost-key.pem` are missing, so generate them first and trust the local
CA:

```sh
brew install mkcert     # macOS — see mkcert docs for other platforms
mkcert -install         # one-time, installs the local CA in your trust store
pnpm run ssl:generate
```

## What's where

- **`index.js`** — bundle entry (`package.json` `main`). Imports use relative `./lib/...`
  specifiers on purpose, because the entry resolves before any `~/*` alias. It runs the Hermes
  polyfills first (`./lib/diagnose-regexp`, `./lib/polyfill-dom-shim`, `./lib/polyfill-crypto`),
  then `./lib/capture-server-handoff` (before expo-router reads the URL on web). It then inlines
  `expo-router/entry` through `expo-router/build/qualified-entry` and `renderRootComponent`. On
  web, it awaits `prefetchBootRoutes()` (`core/lib/route-prefetch.ts`) before the first render.
- **`app/`** — Expo Router route tree. `_layout.tsx` imports `~/lib/configure-core` first (which
  calls `configureCore(appConfig)` at module-init), then mounts the server-address gate, which
  loads core's Providers with a dynamic import once a server address resolves. The polyfills are deliberately not imported here — see the comment at the top of `index.js`.
- **`lib/app-config.ts`** — `CoreConfig` value handed to core at boot. Branding, server
  shortcuts, Sentry creds, VAPID key, privacy and source URLs.
- **`lib/configure-core.ts`** — side-effect-only module imported by `_layout.tsx` first (before
  any other `@tinycld/core/*` import) so `configureCore` runs first.
- **`lib/use-server-address-gate.ts`, `lib/gate-screens.tsx`** — the server-address gate that
  `_layout.tsx` mounts, and the screens it shows while it resolves.
- **`lib/use-launch-terms-prompt.ts`** — sends an owner to Package terms at launch when a package's
  terms have no decision yet.
- **`lib/use-mark-bundle-healthy.ts`** — marks the active OTA bundle healthy once the real
  provider tree commits (native crash-rollback waits for it).
- **`tinycld.config.ts`** — generated source of truth for installed packages (a typed
  `definePackageEntry` array). Core derives stores/sidebars/providers/registry/seeds from it
  at runtime. Gitignored.
- **`tinycld.seeds.ts`** — generated Node-only seed list, kept out of the app bundle. Gitignored.
- **`lib/generated/`** — generator output: `tinycld-config.ts` shim, `package-help.ts`,
  `package-icons.ts`, `report-panels.ts`, `uniwind-sources.css`, a `<slug>-api.ts` of payload
  types for each package with a `payloads` block, and the `@tinycld/app-generated` `package.json`. Gitignored.
- **`scripts/generate.ts` + `scripts/gen-*.ts`** — the lean generator. Walks the workspace
  members with a `manifest.ts` (via `../tinycld.packages.ts`), writes route re-exports,
  `tinycld.config.ts`/`tinycld.seeds.ts`, help, uniwind sources, PocketBase migration/hook
  symlinks, the Go server wiring (incl. `server/bundled-packages.json`, `server/ports.json`
  and `server/form_hosts.json`) and the CLI wiring. It runs each package's build step
  (`gen-build.ts`) and then rewrites the workspace-root files (`writeWorkspaceRoot()`).
  `pnpm run packages:generate` runs it, then `scripts/export-types.ts` (regenerates
  `core/types/pbSchema.ts` + `pbZodSchema.ts`). Runs on `postinstall`.
- **`scripts/dev.ts`** — the dev launcher (proxy + PB + Expo).
- **`server/main.go`** — load env, build `coreserver.Options`, call
  `coreserver.Register(app, opts)` (which initializes Sentry). Module `tinycld.org/tinycld` with
  `replace tinycld.org/core => ../core/server`, and `replace` of PocketBase to the fork in
  `third_party/pocketbase/`. Besides PocketBase's own commands, the binary has `supervise`,
  `export-types`, `create-owner` and `reports validate`.
- **`third_party/pocketbase/`** — the vendored PocketBase fork the server builds against.
- **`modules/`** — local Expo native modules: `app-updater` (OTA bundles) and
  `editor-webview` (the native editor view). **`plugins/`** — the Expo config plugin for
  `app-updater`.
- **`biome-plugins/`** — the GritQL lint plugins the canonical `biome.json` loads: the pbtsdb
  rules, `a11y-state-on-web.grit` (radio, checkbox and switch roles must set their state),
  `hermes-intl.grit` (no Intl feature that the native app's engine lacks) and
  `no-typeof-dom-global.grit` (find the web with `Platform.OS`, not `typeof window` or
  `typeof document`).
- **`tests/`** — `unit/` (vitest), `e2e/` (Playwright), `install/` and `standalone/`
  (install and single-binary Playwright suites), `scripts/` (stub-package scaffolders), and
  the module stubs the vitest config aliases.
- **`docs/`** — package-system reference (`packages.md`) and other design docs.
- **`bin/`** — helper scripts (`server`, `local-docker`, `debug-ios-boot`, `prune-releases.sh`).
  **`config/`** — the container `entrypoint.sh` and `build-downgrades.sh`.
- **`server/pb_migrations/`, `server/pb_hooks/`** — landing dirs for symlinks the generator
  populates from core's `server/` plus each linked feature package.
- **`cli/`** — the user-facing `tinycld` command line tool (Go, module `tinycld.org/cli`).
  A Cobra CLI the server cross-compiles for its own installed package set.
- **`Dockerfile`, `docker-compose.yml`, `eas.json`** — deployment.

## Adding / removing feature packages

There is no `packages:link`/`packages:install` step — linking is the pnpm workspace install.
The install rewrites `pnpm-workspace.yaml`'s `packages:` list: the fixed core members
(`tinycld`, `tinycld/core`, `tinycld/package-scripts`), plus each dir on disk with a
`package.json` and a `manifest.ts`, at the top level or one level down inside a non-member
dir (for example `<parent>/ui`). So adding one is just cloning the sibling and
re-installing. The fastest path is bootstrap:

```sh
cd ~/code/tinycld
npx @tinycld/bootstrap@latest --assemble-only --with <slug>
pnpm install        # links it + regenerates
```

Or by hand:

```sh
cd ~/code/tinycld
git clone git@github.com:tinycld/<slug>.git <slug>
pnpm install        # links it + regenerates
```

This is the same for a third-party package. Do not edit `pnpm-workspace.yaml` by hand;
the next install overwrites it.

Remove one by deleting its sibling clone and re-running `pnpm install`. The set of
linked packages = the set of installed workspace members.

## Command line tool

`cli/` builds the user-facing `tinycld` binary — the end-user tool for scripting Drive,
Mail, Boards, Books, Contacts, Calendar and document/spreadsheet comments from a terminal,
plus core's `search`, `backup` and `form` commands. Each
server cross-compiles its own copy containing exactly the command groups for the packages
it has installed; users download it from Settings → About in the app.
Authentication is an OAuth 2.1 device grant, revocable from Settings → Connected apps.

**This `tinycld` binary is not `tinycld-pkg`** — `tinycld-pkg` (`@tinycld/package-scripts`,
nested at `package-scripts/`) is the per-member *developer* tool that runs biome + tsc +
vitest, described under [Working in this repo](#working-in-this-repo). They are unrelated
programs.

Build it locally:

```sh
pnpm run packages:generate   # from tinycld/
cd cli && go build .
```

A feature package contributes a command group with a `cli` manifest block (`package`,
`module`) plus a Go module exposing
`Register(root *cobra.Command, c *client.Client)`. OAuth scopes are not declared in the
manifest — the package's Go server registers them (`oauth.RegisterPackage`). The generator emits
`cli/cli_extensions.go`, `cli/go.work`, and `cli/search_slugs.go` (all gitignored). The CLI
module deliberately does **not** import `tinycld.org/core` (it pulls in PocketBase). Its one
core dependency is `tinycld.org/core/backup/format`, a separate, dependency-light Go module
at `core/server/backup/format/` (own `go.mod`, resolved by a `replace`), which the `backup`
commands use to read archives locally.

A package command reads the selected context's name with `c.ContextName()`
(`client.ErrNoContextName` for a client made with `client.New`; use
`client.NewInContext` to make a named one). A package keeps its own settings in
one file, `<name>.toml`, beside the CLI's `config.toml`, through
`tinycld.org/cli/pkgconfig` (`Load` / `Save`). The file is per package, not per
context. The name must match `^[a-z][a-z0-9-]{0,31}$` and must not be `config`.
Details: [docs/packages.md](docs/packages.md).

Docs: <https://tinycld.org/docs/command-line-tool> and
<https://tinycld.org/docs/reference/cli-reference>.

## Automation rules

The workflow-rules engine lives in `core/server/automation/` (Go). It binds PocketBase
record hooks, evaluates each user's rules, executes actions, and logs every run. A rule is
When (trigger) / If (optional conditions) / Then (ordered actions), stored in PocketBase and
evaluated server-side — so rules fire whether or not the app is open.

Packages declare their triggers and actions as pure data via an
`automation: { definitions: 'automation' }` manifest block; the generator validates every
definition and merges them into `server/automation_defs.json`, failing the build on a
violation.

Users manage rules at Settings → Rules; some packages (mail) also offer a filtered
per-package view.

Package-author guide: [docs/automation.md](docs/automation.md) and
<https://tinycld.org/docs/anatomy/automation>. User docs:
<https://tinycld.org/docs/automation-rules>.

## Working in this repo

```sh
cd ~/code/tinycld && pnpm install   # at the workspace root (postinstall runs the generator)
cd tinycld
pnpm run checks                     # biome + tsc + core-isolation + fork-drift checks
pnpm run test                       # vitest (this member)
pnpm run test:e2e                   # playwright (this member)
pnpm exec tinycld-pkg test:e2e tests/e2e/help.spec.ts ../contacts/tests/e2e/boots.spec.ts   # named spec files of any members, one run
cd server && go build -o tinycld . && ./tinycld --help
```

Per-member checks run via the `tinycld-pkg` CLI (`@tinycld/package-scripts`): from any
member dir, `pnpm exec tinycld-pkg check` runs biome, then tsc, then vitest for just that member,
and, for a member with e2e specs, a load check of the specs (`playwright test --list`);
`tinycld-pkg check --all` runs every member (the `tinycld` shell, core, and each feature sibling).
The shell's run already lints core and runs core's unit tests, so under `check --all` core runs
only its standalone typecheck, and `test --all` leaves core's tests to the shell's run.

## Code style

See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions — no `useState`/`useEffect` shortcuts,
semantic Tailwind tokens, pbtsdb for data, etc.

## Deploy

Two distributions. A single binary is the quickest way to try TinyCld or to run
a small instance — see
[Running from a single binary](docs/single-binary.md) (no Docker required). For
anything that needs to add packages after install, use the image:

```sh
docker pull ghcr.io/tinycld/tinycld
```

The image bakes the Go binary, Expo web export, PocketBase server, and the
[mail](https://github.com/tinycld/mail),
[calendar](https://github.com/tinycld/calendar),
[contacts](https://github.com/tinycld/contacts),
[drive](https://github.com/tinycld/drive),
[calc](https://github.com/tinycld/calc),
[text](https://github.com/tinycld/text),
[google-takeout-import](https://github.com/tinycld/google-takeout-import),
[boards](https://github.com/tinycld/boards), and
[books](https://github.com/tinycld/books)
packages into one container (the set is fixed in the `Dockerfile` and in
`scripts/ci-assemble-workspace.sh`).
Let's Encrypt certificate handling is baked in (`AUTOCERT_ENABLED`). The `Dockerfile` also
supports Dokku deploys. `deploy/` holds the other targets (see `deploy/README.md`):
`render.yaml` configures Render, including its `/api/health` healthcheck; `fly.toml`
configures Fly.io; `bare-metal/` has example scripts for a systemd install with no Docker.

## License

[AGPL-3.0](LICENSE). Commercial relicensing available — open an issue to discuss.
