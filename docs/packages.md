# Package System

Full technical reference for how TinyCld feature packages are developed,
linked into the app shell, and wired together by the generator. This is the
developer/agent-facing companion to the task-framed website docs at
https://tinycld.org/docs.

> **Scope.** This document describes the *mechanics* — file layout, the
> generator's exact outputs, bundler/test resolution, and the Go server
> wiring. For code-style and data-access conventions see `CONTRIBUTING.md`
> and the root `CLAUDE.md`.

## Contents

- [The big picture](#the-big-picture)
- [Anatomy of a feature package](#anatomy-of-a-feature-package)
- [The manifest](#the-manifest)
- [TypeScript schema integration](#typescript-schema-integration)
- [Linking a package](#linking-a-package)
- [The generator](#the-generator)
- [Bundler & test resolution](#bundler--test-resolution)
- [The Go (PocketBase) server side](#the-go-pocketbase-server-side)
- [Cross-package coupling](#cross-package-coupling)
- [Development loop & where to edit](#development-loop--where-to-edit)

---

## The big picture

TinyCld is an **Expo Router (React Native) + PocketBase** application.
Features are not built into the app — they are **independent sibling git
repos** that get *linked* into a single **app shell** at build time. The app
shell (`tinycld/`) is the only runnable artifact; it ties everything together.

The monorepo root (`~/code/tinycld/`) is a **pnpm workspace**. `pnpm-workspace.yaml`
lists the workspace members and pnpm settings — most importantly `nodeLinker: hoisted`
(an npm-like flat `node_modules`) and `strictPeerDependencies: false`. Linking is
**`pnpm install` at the workspace root**; the postinstall's `link-members` step
materializes the `node_modules/@tinycld/*` symlinks that make each member resolvable
by its package name (pnpm only links depended-on members itself).

Four kinds of code live in the ecosystem:

| Kind | Where it lives | Git | Has `manifest.ts`? | Discovered how |
|---|---|---|---|---|
| **App shell** | `tinycld/` (the repo root) | own repo | n/a | it *is* the runner |
| **`@tinycld/core`** | nested inside the shell repo at `tinycld/core/` | **no separate repo** | **no** | wired in explicitly |
| **`@tinycld/package-scripts`** | nested inside the shell repo at `tinycld/package-scripts/` (the `tinycld-pkg` CLI) | **no separate repo** | **no** | wired in explicitly |
| **Feature packages** | sibling repos (`mail/`, `contacts/`, `calc/`, `calendar/`, `drive/`, `text/`, `boards/`, `books/`, `google-takeout-import/`), or a member nested one level down inside a non-member dir (`<parent>/ui`) | each its own repo + remote | **yes** | auto-discovered |

The defining structural rule: **a directory is a feature package iff it
contains `manifest.ts`.** Core and package-scripts have no manifest, which is
exactly why they are treated as libraries, not features.

```
~/code/tinycld/                       # pnpm workspace root (package.json + pnpm-workspace.yaml)
    tinycld.packages.ts               # getPackages() — reads workspace members
    node_modules/                     # heavy deps (React/RN/Expo/…) are hoisted HERE
        @tinycld/
            core     -> ../../tinycld/core  # pnpm workspace symlink
            mail     -> ../../mail          # pnpm workspace symlink
            contacts -> ../../contacts
            ...
    tinycld/                          # app shell = repo root (the only runnable thing)
        core/                         # @tinycld/core — nested member (own package.json, no manifest.ts)
        package-scripts/              # @tinycld/package-scripts — nested member (tinycld-pkg CLI)
        scripts/generate.ts           # the generator (+ gen-*.ts helpers)
        tinycld.config.ts             # generated source of truth (gitignored)
        lib/generated/                # generated runtime artifacts (gitignored)
        server/                       # Go (PocketBase) — module tinycld.org/tinycld
    mail/   contacts/   calc/   ...   # sibling feature repos (workspace members)
```

There is **no hand-curated package list.** `tinycld.packages.ts::getPackages()`
enumerates the workspace member siblings that contain a `manifest.ts`, plus the
nested `@tinycld/core`. **The set of workspace members present = the set of
linked packages.** A fresh clone has only the nested `@tinycld/core` subtree;
developers clone the siblings they want and re-run `pnpm install`.

> **pnpm-hoisting reality.** With `nodeLinker: hoisted`, pnpm flattens the heavy
> framework deps into the **workspace-root `node_modules`** (an npm-like flat
> tree). Feature siblings declare React / React Native / Expo / pbtsdb /
> `@tanstack/*` as `peerDependencies` and carry no `dependencies` of their own,
> so they resolve those libraries by walking up to the root install. `@tinycld/core`
> declares the full framework peer set so it typechecks standalone; those peers
> are hoisted to the root too, so `tinycld/node_modules/` and `core/node_modules/`
> stay near-empty. Metro watches the workspace
> root and Vitest aliases resolve the same way (see
> [Bundler & test resolution](#bundler--test-resolution)).

---

## Anatomy of a feature package

A minimal package is three files at its repo root: `manifest.ts`,
`package.json`, `.gitignore`. Everything else is optional and declared in the
manifest. A real package (e.g. `contacts/`) looks like:

```
contacts/
    manifest.ts            # metadata + feature declarations (exported default)
    package.json           # name, exports map, peerDependencies (NO dependencies)
    tsconfig.json          # extends ../tinycld/core/tsconfig.package-base.json
    .gitignore             # node_modules/, *.tsbuildinfo, lockfiles
    pb-migrations/         # PocketBase migrations (referenced by literal dir name)
    help/                  # in-app help markdown topics
    server/                # Go server extension (own go.mod)
    tests/                 # vitest unit + playwright e2e specs
    tinycld/contacts/      # ← the actual TS SOURCE lives nested here
        collections.ts     # registerCollections(...)
        types.ts           # ContactsSchema type
        seed.ts            # default async seed fn
        sidebar.tsx
        screens/  components/  hooks/  stores/
```

### Source nesting

The TypeScript source does **not** sit at the repo root — it lives at
`<repo>/tinycld/<slug>/`. The `package.json` `exports` map is what makes the
public specifier `@tinycld/contacts/screens/index`
resolve to `./tinycld/contacts/screens/index.tsx`.

### `package.json`

```jsonc
{
    "name": "@tinycld/contacts",       // the canonical identity (pnpm links by this)
    "private": true,
    "type": "module",
    "exports": {
        "./package.json": "./package.json",
        "./manifest": "./manifest.ts",
        "./types": "./tinycld/contacts/types.ts",
        "./collections": "./tinycld/contacts/collections.ts",
        "./screens/*": "./tinycld/contacts/screens/*.tsx",   // wildcard — required
        "./seed": "./tinycld/contacts/seed.ts",
        "./sidebar": "./tinycld/contacts/sidebar.tsx",
        "./hooks/*": "./tinycld/contacts/hooks/*.ts",
        "./components/*": "./tinycld/contacts/components/*.tsx"
    },
    "scripts": {                         // all four delegate to tinycld-pkg
        "typecheck": "tinycld-pkg typecheck",
        "test": "tinycld-pkg test",
        "test:e2e": "tinycld-pkg test:e2e",
        "check": "tinycld-pkg check"
    },
    "devDependencies": { "@tinycld/package-scripts": "*" },
    "peerDependencies": {                // everything is a PEER, never a dep
        "react": ">=19", "react-native": ">=0.83",
        "expo-router": ">=55.0.0", "pbtsdb": ">=0.5",
        "@tanstack/db": ">=0.6", "@tanstack/react-db": ">=0.1"
    }
}
```

Three rules enforced here:

- **Wildcard exports** (`./screens/*`) — Metro cannot resolve literal bracket
  entries like `./screens/[id]`. A single `"./screens/*": "./screens/*.tsx"`
  matches both `index` and `[id]`.
- **`peerDependencies`, not `dependencies`** — siblings carry almost no runtime
  deps of their own (even heavy ones like `hyperformula`/`yjs` in calc are
  peers; the one exception today is `text`'s small `ulid` dependency). pnpm's `nodeLinker: hoisted` flattens those peers into the
  **workspace-root** `node_modules` (a flat npm-like tree), so siblings resolve
  a single copy by walking up. Always run `pnpm install` at
  the **workspace root** (`~/code/tinycld/`), never inside an individual
  sibling — a per-sibling install would materialize a duplicate `react` /
  `react-native` / `pbtsdb` / `yjs`, and TypeScript would then see two copies
  of every type and emit hundreds of "Type X is not assignable to type X"
  errors.
- **Scripts only delegate to `tinycld-pkg`** — the canonical Biome config is `tinycld/biome.json`
  (`root: false`); a `root: true` copy of it at the workspace root (written by
  bootstrap/the generator, gitignored) lets biome resolve from inside any member.
  It is a copy, not an `extends`, because a file-path `extends` drops `plugins`.
  A sibling ships **no** `biome.json` by default and inherits those rules; it adds
  one only to override a rule (`{ "root": false, "extends": "//", … }`). Never
  write `"extends": ["../tinycld/biome.json"]`: Biome then fails to load the
  GritQL plugins. A sibling's scripts are `typecheck`, `test`, `test:e2e` and
  `check`, each a `tinycld-pkg` call.

### `tsconfig.json`

Siblings extend core's base config by the **relative** path
`../tinycld/core/tsconfig.package-base.json`, not the bare
`@tinycld/core/...` specifier: Playwright resolves `extends` itself and checks
only `<member>/node_modules/`, so the hoisted symlink is never found. The base
has no `paths` and no `baseUrl`; a sibling declares only its own
`~/tinycld/<slug>/*` self-alias. Every
`@tinycld/*` dependency — `@tinycld/core`, `@tinycld/app-generated`, and any
cross-sibling dep — resolves **by package name** through the
`node_modules/@tinycld/*` symlinks + each package's `exports` map under
`moduleResolution: bundler`, so **no sibling tsconfig needs a `paths` entry for
any `@tinycld/*` dep**:

```jsonc
{
    "extends": "../tinycld/core/tsconfig.package-base.json",
    "compilerOptions": {
        "paths": {
            "~/tinycld/contacts/*": ["./tinycld/contacts/*"] // own source only
        }
    },
    "include": ["tinycld/**/*.ts", "tinycld/**/*.tsx"],
    "exclude": ["node_modules", "server", "pb-migrations", "tests/**/*.spec.ts"]
}
```

### `.gitignore`

Every sibling must ignore `node_modules/`, `*.tsbuildinfo`, lockfiles, and
`.DS_Store`. If a `node_modules/` or lockfile slips in, delete both:

```sh
rm -rf ../<sibling>/node_modules ../<sibling>/package-lock.json
```

### Import conventions inside a sibling

```tsx
import { EmptyState } from '@tinycld/core/components/EmptyState'   // core
import { useOrgHref } from '@tinycld/core/lib/org-routes'          // core
import { ContactRow } from '../components/ContactRow'              // same pkg (relative)
import { Pressable } from 'react-native'                           // app shell node_modules
```

- `@tinycld/core/*` resolves to core. A sibling's tsconfig maps only its own
  `~/tinycld/<slug>/*` (for tests and tsc; Metro has no `~` alias), so `~/*`
  never reaches core from a sibling.
- Same-package modules use **relative** imports (`../components/...`).
- Siblings must **not** import each other directly — see
  [Cross-package coupling](#cross-package-coupling).

---

## The manifest

The default export of `manifest.ts` drives the entire generator. Only the four
base identifiers (`name`, `slug`, `version`, `description`) are required; every
other field opts the package into one generator capability.

```ts
const manifest = {
    name: 'Contacts',                          // human-readable
    slug: 'contacts',                          // URL segment + collection prefix
    version: '0.1.0',
    description: 'Shared contacts for your organization',

    routes: { directory: 'screens' },          // signed-in app routes
    publicRoutes: { directory: 'public-screens' }, // public top-level routes

    nav: {                                     // nav-rail entry
        label: 'Contacts',
        icon: 'users',                         // lucide-react-native name
        order: 10,
        shortcut: 'o',                         // single char; unique across packages
    },

    migrations: { directory: 'pb-migrations' },
    hooks: { directory: 'pb-hooks' },          // PocketBase JS hooks (and the
                                               // caldavHook/webdavHook seams)

    collections: { register: 'collections', types: 'types' },

    sidebar: { component: 'sidebar' },         // and/or provider: { component: 'provider' }
    settings: [{ slug: 'provider', label: 'Provider', component: 'settings/provider' }],

    help: { directory: 'help' },
    seed: { script: 'seed' },
    tests: { directory: 'tests' },

    server: { package: 'server', module: 'tinycld.org/packages/contacts' },
    build: { script: 'build' },                // pre-bundle build artifact (e.g. webview)

    dependencies: ['drive'],                   // other package slugs (seed ordering)
}

export default manifest
```

### Field reference

| Field | Effect when present |
|---|---|
| `name` / `slug` / `version` / `description` | Required identifiers. `slug` is the URL segment and collection-name prefix. |
| `routes.directory` | Each file becomes an authenticated route under `app/a/(app)/<slug>/`. A package with `routes` needs `<directory>/_layout.tsx` (a Stack), or its deep links fail after sign-in. |
| `publicRoutes.directory` | Each file becomes a public route under `app/p/<slug>/` (outside the authenticated `app/a/(app)/` group — e.g. drive's share routes). |
| `nav` | Adds a nav-rail entry. `shortcut` registers a `t <letter>` jump and must be unique (validated at generate time). |
| `migrations.directory` | `*.js` migrations symlinked into `server/pb_migrations/`. |
| `hooks.directory` | PocketBase JS hooks symlinked into `server/pb_hooks/`. |
| `collections` | `register` + `types` export subpaths; wires pbtsdb collections and the schema type. |
| `sidebar` / `provider` | A package may contribute a sidebar component, a context provider that wraps app children, or both. The provider is emitted as a `{ load: () => import(...) }` thunk — not `lazy()` — and core resolves every provider before the route tree mounts (`core/lib/packages/provider-loader.ts`), so the package area never suspends on it. |
| `settings[]` | Org-administration panels (`slug`, `label`, `component`), admin-only, at `/a/settings/<pkgSlug>/<slug>`. See [Extension points](#extension-points-settings-panels-and-sidebar-slots) below. |
| `accountSettings[]` | Per-user panels, same shape as `settings`, listed in Settings' **Account** group and open to every role, at `/a/settings/account/<pkgSlug>/<slug>`. |
| `systemSettings[]` | Deployment-wide panels (`slug`, `label`, `component`, optional `keyPrefix`), owner-only, at `/a/settings/system/<pkgSlug>/<slug>`. |
| `slots[]` | Names of sidebar slots this package exposes for *other* packages to render into. Free-form strings; duplicates within one manifest are a generator error. Render with `<SidebarSlot target="<this-slug>" slot="<name>" />` from `@tinycld/core/components/sidebar-primitives`. |
| `sidebarContributions[]` | Inverse of `slots`: this package's contributions into *another* package's slot. Each `{ target, slot, component, order?, label? }` is generator-validated. `label` names the contribution where the host lays the slot out as tabs. `target: 'core'` renders into a slot core owns (see [Setup wizard steps](#setup-wizard-steps-setupsteps)). |
| `setupSteps[]` | Steps this package adds to the first-run setup wizard (`id`, `label`, `module`, `order?`). See [Setup wizard steps](#setup-wizard-steps-setupsteps) below. |
| `reportPanels[]` | Panels for this package's own app paths that a report's detail row opens beside the report: `{ path, component }`. `path` is one or more segments of letters, digits, `-` and `_`, under the package slug, distinct within the package; `component` is a module path under `tinycld/<slug>/`, resolved through the package's `exports` map as `settings[].component` is, whose default export takes `ReportPanelProps`. Emitted to `lib/generated/report-panels.ts`. See [Shipped and saved reports](#shipped-and-saved-reports). |
| `help.directory` | `<id>.md` topics and any images they reference (relative to the directory) surfaced in the in-app help hub. |
| `seed.script` | Dev sample-data function. |
| `server` | Go server extension: `package` is the subdir, `module` is its Go module path. The module exports ONE entry point, `Register(app *pocketbase.PocketBase)`, called by the generated registrar — the same call in every composition. |
| `ports[]` | Public TCP ports this package's server code listens on: `{ name, port, addrEnv?, enabled? }`. `name` is the stable name the server code asks for (`[a-z0-9-]+`, and not one of the reserved names `http` / `https` / `http-redirect`, which the supervisor uses for its own listeners). `addrEnv` names an env var that overrides the listen address; `enabled` (`{ env, default }`) names an env var that turns the port on or off. Generator-validated for duplicate names/ports across packages and materialized to `server/ports.json`; the supervisor that holds the public ports binds each one once and passes it to the server child. |
| `payloads` | `{ package }` — dir (relative to the member root, e.g. `'server/api'`) of a **self-contained** Go package holding one exported struct per HTTP request/response. The generator parses it with go/ast (never imports it) and emits `lib/generated/<slug>-api.ts`, importable as `@tinycld/app-generated/<slug>-api` — the Go structs are the single source of truth for API payload shapes, consumed by both the web client and the CLI. Constraints (hard generation errors otherwise): no imports beyond `time`, structs + basic-literal consts only, every exported field json-tagged, no embedded fields, no `any`. |
| `cli` | `{ package, module }` — Go module (same shape as `server`) exposing `Register(root *cobra.Command, c *client.Client)`; the generator wires it into the `tinycld` CLI (`cli/cli_extensions.go`, `scripts/gen-cli.ts`). No command list and no OAuth scopes here: Cobra owns the commands, and the package's Go server registers its scopes (`oauth.RegisterPackage`). |
| `search` | `{ adapter, label? }` — joins the global `/` search palette. `adapter` is an exports subpath to a module exporting `useSearchActions`; rows come from core's federated `/api/search`, which reads the package's Go-registered search source (`search.RegisterSources`). |
| `eventSources[]` | Read-only items this package contributes to another package's grid: `{ target, id, label, module, color?, order? }`. `module` exports `useEventSource` (contract in `core/lib/event-sources/types.ts`). The target must declare `eventSourceHost`. |
| `eventSourceHost` | `true` when this package hosts event-source contributions (mounts the collectors, merges the items, renders the per-source toggles). A contribution to a package without it fails generation. |
| `repository` | `{ url, issueTemplate? }` — where the help screen's "report an issue" link opens for this package. |
| `tests.directory` | Where the package's tests live. |
| `automation` | `{ definitions }` — exports subpath to a pure-data module default-exporting `AutomationDefinitions<PkgSchema>`: the package's workflow-rules **triggers** (record events users build rules on) and **actions** (record-ops core executes anywhere, or native Go handlers registered via `automation.RegisterAction`). Generator-validated and materialized to `server/automation_defs.json`; the engine resolves and serves the catalog to the builder UI. Full authoring guide: [automation.md](automation.md). |
| `notifications` | `{ events }` — exports subpath to a pure-data module default-exporting the package's notification events (`PackageNotifyEvents`: name → channels + variant) and augmenting core's `NotificationEvents` with their payload types. Core composes the dispatcher's registry from every installed package at boot; core's own list names no package. |
| `notificationTypes[]` | The server notification types the package sends, `{ type, label, settings? }`: `type` is the exact `Type` of its `notify.NotifyParams`, `label` the text of its switch. Settings → Notifications shows one switch per type under the package's nav label, and the server skips a type the user turned off; core lists no package's types. `notify.DeliverToUser` does this check itself. A package that writes a notification another way (for example a silent row with no push) must call `notify.IsMuted(app, userID, type)` (`core/server/notify/muted.go`) first and skip a muted type, so the switch has the same effect on every path. `settings` is an optional exports subpath to a component (default export, no props, stores its own preferences) shown under the switch while the type is on, for settings that refine it. The generator carries the switches into the config and the `settings` components into each package's generated `notificationSettings` (`{ type, Component }`, lazily imported). Keep the list complete with a package unit test over `serverNotificationTypes(serverDir)` from `@tinycld/core/lib/packages/server-notification-types`: it reads the `Type` of every `NotifyParams` literal in the server directory and its subdirectories, resolves a constant or variable through every string assigned to it, and returns any `Type` it cannot resolve, which the test fails on (see `drive/tests/notification-types.test.ts`). Generation fails when a `type` or `label` is empty, when two entries (of one package or of two) declare the same `type`, and when a `type` is one of core's own (any type that starts with `core.`, and the types of `CORE_NOTIFICATION_GROUPS` in `core/lib/notification-groups.ts`). Start each type with the package's slug. |
| `recordLabels` | `{ <collection>: { format, relations? } }` — how core's relation pickers (the rule builder's record picker, a form's person field) and a rule's relation `{{placeholder}}` name a record, and how the pickers search a record of one of this package's **own** collections (`<slug>_*`). `format` is literal text with `{field}` and `{relation.field}` placeholders; `relations` maps each relation the format reads to its target collection, e.g. `{ mail_addresses: { format: '{local_part}@{domain.domain}', relations: { domain: 'mail_domains' } } }`. A format reads at most one relation, and only a single (not multi) relation. The picker fetches the related row through `materialize()`, and its search matches what it shows: each word of the term (split on spaces and on the format's literal text) must appear in an own field, or in a related field, which the picker resolves to related ids with one bounded query of the related collection. Without an entry the picker falls back to the server's display-field heuristic (`name`, `title`, `label`, `subject`, `display_name`, `email`, `username`, else the id). Generator-validated; parsed at runtime by `core/lib/record-labels/`, and copied into `server/automation_defs.json` for the rules engine (`core/server/automation/record_labels.go`). |
| `forms` | `{ hosts, ui }` — two exports subpaths. `hosts` is a pure-data module declaring which of the package's records carry a form and their built-in fields; the generator materializes it to `server/form_hosts.json`. A host may declare `layout` (pages, a page and width per built-in, default rules) for its default form: the first seeded form and every new form an admin starts from Settings → Forms → New form. A width is `full`, `half`, `third`, `quarter` or `auto` (the field's content width, capped at the row). A layout field may give a `narrowWidth` (one of the same widths): the seeded field's width when the form is narrower than 640 px; without it a quarter is half there, `auto` stays `auto` and the others are full. A layout field may also give a `description` (at most 500 characters): the built-in's help text, copied into the seeded field and into a stored form that gains the built-in later. A `text` built-in may declare `maxLength` (1 to 10000; refused on any other kind): the form refuses a longer value before the save, and the server refuses a write that changes the column to a longer value, keyed by the column (`<Label> is too long`). `ui` is the host's form UI module. Design: `docs/superpowers/specs/2026-10-14-forms-engine-design.md` in the workspace-root repo. |
| `build.script` | A build script run before bundling (e.g. an embedded webview bundle). |
| `dependencies[]` | A **slug-only** list of other packages — **advisory + seed-ordering only.** Used to topologically sort seed execution and as a soft hint; it imposes **no** version constraint and is never a compile-time import. |
| `peerVersions` | `{ '<slug or @tinycld/core>': '<semver range>' }` (e.g. `{ '@tinycld/core': '>=2.1 <3' }`) — **enforced** semver ranges keyed by slug. See [`dependencies` vs `peerVersions`](#dependencies-vs-peerversions) below. |
| `terms` | `{ file, version }` — terms and conditions the **owner must accept before the package is used in the app**. `file` is a markdown file in the package (e.g. `'TERMS.md'`); `version` is a label of 1-50 characters (`A-Z a-z 0-9 . _ -`) that you change when the text changes. The server stores the text, the declared version, the accepted version and the owner's decisions; a package is pending while the declared and accepted versions differ. Core's server does not refuse a pending package: the client gates it. Omit it and the package needs no acceptance. |

Every manifest value the generator writes into generated code is checked
first (`scripts/validate-generated-field.ts`): `assertSafeImportField` allows
only `[A-Za-z0-9_./@-]`, and `assertSafeExportSubpath`, for an exports subpath
such as a `component`, a `module` or `notificationTypes[].settings`, also
refuses a leading `/` and a `..` segment, so the subpath stays inside the
package. Generation fails with the field's name.

#### Help screenshots

A package regenerates its help images with one command, run inside the member:

```sh
pnpm exec tinycld-pkg help:screenshots [--topic <topic-id>]
```

- **Lives in:** a new verb `help:screenshots` in `tinycld/package-scripts/src/cli.ts` (`Verb` in `targets.ts`, runner in `runners.ts`), so it works for any member and uses the same discovery as `test:e2e`.
- **Input:** `<member>/help/screenshots.ts`. Its default export is `{ [topicId: string]: Shot[] }`. A `Shot` is `{ name: string; setup: (page: Page) => Promise<void>; target?: string }`. `setup` drives the real UI with the helpers from `@tinycld/core/e2e-helpers` (`login`, `navigateToPackage`, `clickSidebarItem`) and must not write data through raw PocketBase calls. The runner logs in before `setup`. `target` is an optional CSS selector string to clip to, otherwise the viewport. Types: `import type { ScreenshotPlan } from '@tinycld/package-scripts/help-screenshots'` and use `satisfies ScreenshotPlan`.
- **Output:** for each shot, `help/images/<name>.png` (light) and `help/images/<name>.dark.png` (dark), where `<name>` follows `<topic-id>-<n>`. The same `setup` runs twice, once per `colorScheme`.
- **Data:** it runs against the seeded e2e server; the script never seeds by itself.
- **Behaviour:** the command uses the member's own `playwright.config.ts` (web server, ports) with one worker and no retries. A file is written only after both `setup` and the screenshot succeed. An unknown `--topic` and a bad plan (missing or empty topic, invalid or duplicate shot name, name without the `<topic-id>-` prefix) fail the run before the servers start. The viewport is 1280x800. Light and dark come from the browser colour scheme. `--topic` needs no `--` separator. Light files are written before dark files, so a failed dark shot leaves a mismatched pair: rerun the topic. A removed shot leaves its PNGs behind: delete them by hand.
- **Not in scope of the core change:** the generator and renderer only consume the files this command writes.

### `dependencies` vs `peerVersions`

These two fields look similar but do different jobs — keep them distinct:

- **`dependencies`** is a **slug-only** array (`['drive']`). It is **advisory + seed-ordering only**: the generator uses it to topologically sort seeds (a package's declared deps seed first) and as a soft presence hint. It carries **no** version information, is never enforced, and is **not** a compile-time import (a hard `@tinycld/<slug>` import would break the lean-shell guarantee — see [Cross-package coupling](#cross-package-coupling)).
- **`peerVersions`** declares **enforced semver ranges** keyed by slug, e.g. `{ '@tinycld/core': '>=2.1 <3' }`. It is checked by the **version-compatibility solver** (Setup → Versions UI): a proposed version change is **blocked** if it would leave any declared range unsatisfied. The check runs in the UI before **Apply**, and again **authoritatively on the server** before the change is actually applied. Before the new files are fetched, only the ranges of packages the change leaves alone are known, so those are checked first; the ranges declared by each target version are checked after the rebuild fetches it, before anything goes live. A package being updated is therefore never held back by its own old range, so core and its features can move past a bounded range (`<0.7.0`) together.

A package can contribute **only** a settings panel (no nav, no routes — like
`@tinycld/google-takeout-import`), or purely `publicRoutes`, or any
combination. The generator loads the manifest with a dynamic `import()`
(`scripts/load-manifest.ts`, run under tsx), so keep it a plain object literal
with no runtime imports: it is evaluated at generate time, outside the app.

### Collection naming and package access enforcement

**Name every collection your package creates `<slug>_*` (or exactly the
slug).** That is more than a style rule: `core/server/pkgaccess` resolves
which installed package (pkg_registry) owns a collection by this convention —
dashes in a slug match underscores in the name — and enforces the per-user
`org_pkg_access` level on it server-side. A `readonly` or `none` user's
writes to owned collections are refused on the REST record endpoints, the
DAV protocol servers, and mail's IMAP/SMTP sessions; reads stay governed by
the collection's own rules. The client mirrors the same resolution in
`usePkgAccess` for UI gating.

Because ownership is name-derived, enforcement covers TS-only packages with
no Go of their own. A collection named outside the convention is treated as
core/shared data and gets **no** package-access enforcement — deliberate for
genuinely shared infrastructure (drive's polymorphic `comment_mentions`),
a silent hole for anything else.

### Package terms (`terms`): how the gate works

A package that declares `terms: { file: 'TERMS.md', version: '2026-11-01' }` is closed in the app until the **owner** accepts that version. Core does all of it; the package ships only the markdown file and the version label.

- **State.** The boot sync writes the declared version to `pkg_registry.terms_version` and the text to the `pkg_terms` collection. `pkg_registry.terms_accepted_version` is the version the owner accepted. The package is **pending** while `terms_version` is not blank and differs from `terms_accepted_version`.
- **Decision.** The owner's client inserts a `pkg_terms_decisions` row (`pkg`, `terms_version`, `decision`: `accepted` or `declined`). The server records the user and the time, writes the audit log, and on `accepted` sets `terms_accepted_version`. A decline changes nothing else. Nobody edits or deletes a decision, and a non-superuser cannot write the two registry fields.
- **A new version.** Change `terms.version` when the text changes. After the upgrade the package is pending again. A change of the text with the same `version` does not ask again.
- **The gate is in the client.** `useTermsBlocked()` (`core/lib/packages/use-package-terms.ts`) gives the pending slugs. While a package is pending:
  - its route shows the terms with Agree / Decline to the owner and a waiting screen to everybody else (`PackageTermsGate`); its sidebar is hidden;
  - admins, members and guests have no nav entry for it; the owner keeps the entry;
  - its settings links and panels, help topics, search scope and rows, and sidebar-slot contributions are hidden for everybody;
  - the setup wizard's Apps step shows it off, and Agree in the terms dialog turns it on;
  - an owner who has not decided lands on Settings → Package terms at launch. A declined package does not ask again.
- **The server does not enforce terms.** No collection rule, route or search source reads the terms state: a request for a pending package's records or routes is answered as for any other package. Do not rely on terms as access control.
- **No terms.** A package without `terms` has a blank `terms_version` and is never pending. A build in which no package declares terms runs no terms query.

### Manifest variation across shipped packages

- **contacts / mail / boards** use only `sidebar`; **calc / text** use only `provider`;
  **calendar / drive / books** use both.
- **mail**, **drive** and **books** declare `settings`; **mail** also declares `systemSettings`.
- **boards** (GitHub), **mail** and **google-takeout-import** declare `accountSettings`.
- **calc** and **text** declare cross-package `dependencies` (`['drive']`).
- `nav.shortcut` is optional.
- A package with a `tests/` dir need not declare `tests` in the manifest
  (mail omits it — test discovery is glob-based, see below).

---

## TypeScript schema integration

The type system is fully integrated end-to-end so `useStore('contacts')` is
strongly typed.

`types.ts` exports a `{PascalSlug}Schema` type keyed by collection name:

```ts
import type { UserOrg } from '@tinycld/core/types/pbSchema'

export interface Contacts { id: string; first_name: string; /* … */ owner: string }

export type ContactsSchema = {
    contacts: { type: Contacts; relations: { owner: UserOrg } }
}
```

`collections.ts` exports a **named** `registerCollections` that intersects
core's `Schema` with the package schema and returns a name→collection map:

```ts
import type { CoreStores } from '@tinycld/core/lib/pocketbase'
import type { Schema } from '@tinycld/core/types/pbSchema'
import type { createCollection } from 'pbtsdb/core'
import { BasicIndex } from 'pbtsdb/core'
import type { ContactsSchema } from './types'

type MergedSchema = Schema & ContactsSchema

// Hoisted so every collection in this package shares one object literal —
// `indexing` for the TanStack DB passthrough, `onDemand` for the sync posture
// core uses for all of its own collections.
const indexing = {
    collectionOptions: { autoIndex: 'eager' as const, defaultIndexType: BasicIndex },
}
const onDemand = { syncMode: 'on-demand', realtime: 'query' } as const

export function registerCollections(
    newCollection: ReturnType<typeof createCollection<MergedSchema>>,
    coreStores: CoreStores,            // access core collections as relation targets
) {
    const contacts = newCollection('contacts', {
        omitOnInsert: ['created', 'updated', 'deleted_at'] as const,
        relations: { owner: coreStores.users },   // where expanded records are FILED
        ...onDemand,
        ...indexing,
    })
    return { contacts }
}
```

`relations` (not `expand`) names the collection each expanded record is filed
into; rows never carry an `expand` property. Read a relation through
`materialize()`, a join, or `target.get(id)`.

`...onDemand` is the default posture for a new collection: with
`syncMode: 'on-demand'` only the rows a live query asks for enter the store,
and `realtime: 'query'` subscribes with that query's own filter, so the
subscription covers exactly the rows the query holds. Declare
`alwaysFetchRelations` only when this collection is the sole path by which rows
enter a target — a target with a query of its own already loads itself, so the
expand just enlarges every request here.

The generator emits each package's `{Pkg}Schema` into a single literal
intersection — `MergedPackageSchema` in `tinycld.config.ts` (e.g.
`CalcSchema & ContactsSchema & …`) — and `pocketbase.ts` forms
`type MergedSchema = Schema & MergedPackageSchema`. The intersection is written
out **literally** rather than derived from `typeof tinycldConfig`: deriving it
would create a circular type reference (the config's `coreStores` field flows
through `createCollection<MergedSchema>`). At runtime, `buildPackageStores`
(in `core/lib/packages/derive-stores.ts`) spreads each entry's
`registerCollections(...)` call to assemble the package store map. See
[The generator](#the-generator) for the full config-and-derive picture.

### `seed.ts`

A package's seed exports a **default async function** receiving a `SeedContext`
carrying the seeded user (single-org: seeds own data by the user id directly).
The type is in `core/lib/packages/config-types.ts`:

```ts
import type PocketBase from 'pocketbase'

interface SeedUser { id: string; username: string; email: string; name: string }

interface SeedContext {
    // `username` is what mail derives mailbox addresses from — derive from it,
    // never from the email local-part, or seeded users get a different address
    // than the server would provision.
    user: SeedUser
    // The seeded collaborator, for fixtures that need a second person (a
    // shared calendar, a share recipient). Use it for "the other person";
    // never query `users` for `id != user.id`, which finds real accounts that
    // no user-scoped reset can clean up. Optional: without it, skip the
    // multi-user fixtures.
    companion?: SeedUser
    // 'demo' for the hosted demo workspace (seed-db --mode demo and the
    // nightly demo reset), 'test' for development and e2e. A demo seed may
    // set up a finished workspace; e2e needs the state its specs start from.
    mode: 'test' | 'demo'
}

export default async function seed(pb: PocketBase, ctx: SeedContext): Promise<void> {
    // …create sample records via pb
}
```

Seeds run in dependency order: if a package declares `dependencies: ['drive']`,
drive's seed runs first. The generator wires every seed into `tinycld.seeds.ts`;
the `deriveSeeds` helper (`core/lib/packages/derive-seeds.ts`) topologically
sorts them at run time.

---

## Linking a package

Linking is plain **pnpm workspace resolution** — there are no bespoke
`packages:link` / `packages:install` / `packages:unlink` scripts anymore (they,
and `scripts/link-package.ts` / `scripts/install-package.ts`, were deleted). To
add a feature package:

```sh
# 1. Clone the package repo as a sibling of the app shell.
cd ~/code/tinycld
git clone <git-url> contacts            # → ~/code/tinycld/contacts

# 2. Run pnpm install at the WORKSPACE ROOT (not inside the sibling).
cd ~/code/tinycld
pnpm install
```

What `pnpm install` does:

1. Reads the `pnpm-workspace.yaml` `packages:` list and the sibling's own
   `package.json` for its **canonical name** (`@tinycld/contacts`).
2. The root `postinstall` runs `link-members.ts` first: it creates the
   `node_modules/@tinycld/<name>` symlink (scoped names nest under the scope
   dir) pointing at each sibling, so each package name resolves everywhere
   (the generator's package builds import `@tinycld/core` by name).
3. Then `pnpm run packages:generate` materializes the on-disk artifacts the
   generator owns (route shims, `tinycld.config.ts`, `lib/generated/`,
   migration symlinks, Go wiring — see [The generator](#the-generator)).
4. Then `link-members.ts` runs again to add `@tinycld/app-generated`, whose
   target (`lib/generated/`) exists only after the generator.

To **remove** a feature package, delete its sibling clone (or its entry from
the workspace list) and re-run `pnpm install` at the root.

`getPackages()` now enumerates the workspace members that contain a
`manifest.ts` (plus nested core). The set of cloned-and-installed members is
the source of truth — there is no hand-curated list and nothing to `git add`
under `node_modules/@tinycld/` (those symlinks are local-only, created by
`link-members.ts`).

---

## The generator

`tinycld/scripts/generate.ts` (with its `gen-*.ts` helpers) is now **thin**.
pnpm owns package linking, and most of what the old generator hand-wrote into
`lib/generated/` is now **derived at runtime** from a single typed config (see
[Config & runtime derivations](#config--runtime-derivations) below). The
generator only emits the artifacts that genuinely have to exist on disk before
the bundler runs.

It runs on `postinstall` (between two `link-members.ts` passes: the first
links the members it imports, the second links `@tinycld/app-generated` once
the generator has created it), via `pnpm run packages:generate`, and
automatically before `dev`. It walks `getPackages()` and, **for every output below, the result
is gitignored — never commit any of it.**

For each linked package it reads `manifest.ts` and emits **only**:

### A. Route re-exports → `app/a/(app)/<slug>/**`

For each file under `routes.directory`, a one-line re-export shim that plugs a
sibling screen into Expo Router's filesystem routing — Expo Router needs real
files on disk, so these can't be derived at runtime:

```ts
export { default } from '@tinycld/contacts/screens/index'
```

`publicRoutes` work the same way but land under the public tree — `app/p/<slug>/`
(e.g. drive's share routes) — rather than the signed-in `app/a/(app)/` tree. The
generated public-route shims are gitignored; any hand-written layout/index files
in the public tree stay tracked and are force-added despite the gitignore.

### B. `tinycld.config.ts` (via `scripts/gen-config.ts`)

The **single source of truth** for what's installed — a typed array, one entry
per linked package, each built by
`definePackageEntry<PkgSchema>()({ manifest, registerCollections, sidebar, provider, settings, accountSettings, systemSettings, notificationSettings, sidebarContributions, search, eventSources, setupSteps, automation, notifyEvents, formHosts, formHostsUi })`
(each optional field only when the package declares it).
It also emits `MergedPackageSchema` as a **literal** intersection of every
package's `{Pkg}Schema` (`CalcSchema & ContactsSchema & …`); `pocketbase.ts`
forms `type MergedSchema = Schema & MergedPackageSchema` from it. (It must be a
literal intersection, not `typeof tinycldConfig`-derived, to avoid a circular
type reference through `coreStores` → `createCollection<MergedSchema>`.) This is
the bundled (Hermes-safe) config — it carries no Node-only seed code.

### C. `tinycld.seeds.ts`

Seed wiring lives in a **separate** Node-only file, *not* in
`tinycld.config.ts`. Seed modules use Node `import.meta.dirname` / `fs`, which
Hermes (iOS) can't bundle — keeping them out of the bundled config is what lets
the app build for native. The `deriveSeeds` helper consumes this at run time.

### D. `lib/generated/*`

The generated runtime artifacts that must exist on disk live under
`tinycld/lib/generated/`. The whole directory is gitignored. It contains:

- **`package.json`** — makes `lib/generated/` itself the `@tinycld/app-generated`
  package, so member code can import generated output by the stable name
  `@tinycld/app-generated/*`. (`@tinycld/app-generated` is **not** a workspace
  member, so pnpm doesn't link it — the second `link-members.ts` pass creates
  that symlink explicitly, which is why the generator must run *before* it.)
- **`tinycld-config.ts`** — the generated re-export/entry the runtime helpers
  consume (paired with the top-level `tinycld.config.ts` source of truth).
- **`package-help.ts`** — parsed help-topic frontmatter + bodies (core included
  explicitly). Help topics are parsed markdown content, so they're pre-extracted
  to a generated file rather than derived at runtime.
- **`package-icons.ts`** — the nav/lucide icon map for installed packages.
- **`report-panels.ts`** — every installed package's `reportPanels`, as
  `{ slug, path, load }` (`load` imports the component). Only
  `core/reports/lib/registered-panels.ts` reads it.
- **`<slug>-api.ts`** — one per package declaring `payloads`: TypeScript
  interfaces/consts emitted from the package's Go payload structs (see the
  `payloads` field reference). Orphans from removed members are pruned.
- **`uniwind-sources.css`** — Tailwind v4 `@source` roots (see below).

### E. CSS source roots → `lib/generated/uniwind-sources.css`

Tailwind v4's scanner respects `.gitignore`, and the workspace symlinks live in
gitignored paths — so a utility class used **only** inside a linked package
would silently produce no CSS rule. The generator writes one absolute
`@source "<real-path>";` line per package; `global.css` does
`@import './lib/generated/uniwind-sources.css';`. Diagnose missing styles by
checking `document.styleSheets` in DevTools for a `.your-class { ... }` rule;
if absent, re-run `pnpm run packages:generate`.

### F. PocketBase migrations & hooks → `server/pb_migrations/`, `server/pb_hooks/`

Each package's `pb-migrations/*.js` is **symlinked** into the shared
`server/pb_migrations/`; `pb-hooks/*` are symlinked into `server/pb_hooks/` the
same way. Core's migrations are symlinked in via a separate explicit pass (core
has no manifest, so it doesn't flow through the per-package loop). Note the
source-dir naming difference: siblings use `pb-migrations` (hyphen); core uses
`pb_migrations` (underscore).

The on-disk PocketBase migrations are the **source of truth** for the TypeScript
schema types: `tinycld/core/types/pbSchema.ts` and `pbZodSchema.ts` are
**generated** (gitignored) from them on every install. Never hand-edit those two
files — regenerate by re-running the install/generate. (Likewise the per-package
`core/types/pb*Schema.ts` are generated, not authored.)

#### Rules for a migration file's top level

A migration file's top level runs at every boot, and again for each `up` or
`down` call. The server does not keep a migration's JS runtime after the file
registers its migrations: each call builds a new runtime and runs the top level
again to get its function (see `third_party/pocketbase/FORK.md`). So:

- The top level may only declare values and functions and call `migrate()`.
- Put every side effect (a save, a delete, a query) inside `up` or `down`.
- `up` and `down` share no runtime state. A value that `up` sets is gone when
  `down` runs.
- The number and order of the `migrate()` calls must not depend on time, the
  environment or data. A call whose re-run makes a different number of
  `migrate()` calls fails with an error.

### G. Go server wiring → `server/package_extensions.go` + `server/go.work`

See [the Go server section](#the-go-pocketbase-server-side).

There is ONE generated registrar, `registerPackageExtensions`, and every
composition calls it. `server/main.go` (built without the `embedded` tag) is
the self-hosted entry point: it branches to `supervise` when that is the first
argument (before PocketBase exists), and otherwise passes the registrar to
`coreserver.Register`. A build that supplies its own `main` sets
`-tags embedded` and links this package for the same registrar.

What the generator **no longer** emits: `package-collections.ts`,
`package-registry.ts`, `package-sidebars.ts`, `package-providers.ts`,
`package-settings.ts`, and `package-seeds.ts`. Those are all derived at runtime
from `tinycld.config.ts` / `tinycld.seeds.ts` — see below. It also no longer
maintains a `node_modules/@tinycld/*` shim: `link-members.ts` owns those
symlinks (created in the passes before and after the generator).

### Config & runtime derivations

`tinycld.config.ts` is consumed by helpers under `core/lib/packages/`, each of
which replaces a file the old generator used to write:

| Runtime helper (`core/lib/packages/…`) | Exports | Replaces (old generated file) |
|---|---|---|
| `derive-stores.ts` | `buildPackageStores` | `package-collections.ts`'s `packageStores` |
| `static-registry.ts` | `packageRegistry`, `toStaticRegistry` | `package-registry.ts` |
| `derive-components.ts` | `deriveSidebars` / `deriveProviders` / `deriveSettings` / `deriveAccountSettings` / `deriveSystemSettings` / `deriveSidebarContributions` / `deriveNotificationSettings` + the `packageSidebars` / `packageProviders` / `packageSettings` / `packageAccountSettings` / `packageSystemSettings` / `packageSidebarContributions` / `packageNotificationSettings` consts | `package-sidebars.ts`, `package-providers.ts`, `package-settings.ts`, (new) `package-sidebar-contributions.ts`, (new) notification settings |
| `derive-seeds.ts` | `deriveSeeds` (ports the `dependencies` topo-sort) | `package-seeds.ts` |

`usePackages()` still merges the static set (`packageRegistry`) with
runtime-installed DB packages, exactly as before.

`server/bundled-packages.json` also carries each package's terms: `scripts/gen-terms.ts` reads and validates `terms.file`, and `scripts/gen-server.ts` writes `termsVersion` and `termsBody` on the package's row. A package without `terms` has neither key.

### Validation

The generator fails fast on:

- **Duplicate `nav.shortcut`** letters across packages.
- **Duplicate slot names** within one package's `manifest.slots`.
- **`sidebarContributions` targeting an unknown slot** on a present host package — the error lists the host's actual `slots` array so you can spot the typo immediately.
- **`ports`**: a duplicate name or port number across packages, a port outside 1-65535, a name that does not match `[a-z0-9-]+`, or a name that collides with a supervisor-reserved name (`http`, `https`, `http-redirect`).
- **`recordLabels`**: a collection the package does not own (not `<slug>` or `<slug>_*`, dashes as underscores), the same collection labelled by two packages, or a `format` that does not parse — no placeholder, a placeholder that is not `{field}` / `{relation.field}`, an unmatched brace, a relation read but not named in `relations` (or named but not read), or more than one relation.
- **`notifications.events`**: a subpath with no plain-string `./<subpath>` entry in the package's `exports` map, an entry whose file does not exist, or a module with a runtime import from `@tinycld/core` or `@tinycld/app-generated` (use `import type`). The module must be pure data: the generated config imports it, and a runtime import that reaches the dispatcher would make `tinycldConfig` read itself while it initialises.
- **`terms`**: a `version` that is not 1-50 characters of `A-Z a-z 0-9 . _ -` starting with a letter or digit; a `file` that is not a `.md` file, is outside the package, does not exist, is empty, or is larger than 200,000 bytes.

It warns (but does not fail) when:

- A `sidebarContributions` entry's `target` is not a present member. The contribution silently goes inactive — normal for a partial checkout — and wakes up automatically when the target is installed.

### Extension points: settings panels and sidebar slots

The generator threads two manifest-declared extension points through the same lazy-import pipeline. (Package `provider`s are the exception: they are needed on every signed-in boot, so they are loaded up front by `core/lib/packages/provider-loader.ts` rather than `lazy()`-suspended in place.) Both share the same lifecycle: **manifest field → `gen-config.ts` emits a `lazyChunk(() => import(...))` entry (`@tinycld/core/lib/lazy-chunk`) → runtime derivation in `core/lib/packages/derive-components.ts` → host UI calls a React helper that consumes the registry → component loads under `<Suspense>` on first render.**

**Settings panels** come in three registries. Pick by who the panel acts for:

| Field | Acts on | Shown to | Route tree |
|---|---|---|---|
| `accountSettings` | the viewer's own data | every role, in the **Account** group | `settings/account/[...section]` |
| `settings` | the organization | owners and admins, in a group named after the package | `settings/[...section]` |
| `systemSettings` | the whole deployment | owners, in the **System** group | `settings/system/[...section]` |

Each tree resolves against its own registry, so one package can use the same panel slug in more than one. The example below uses `settings`; the other two follow the same pipeline (`packageAccountSettings`, `packageSystemSettings`).

```ts
// tinycld/tinycld.config.ts (emitted)
definePackageEntry<MailSchema>()({
    manifest: { /* ... */ },
    settings: [
        { slug: 'provider', label: 'Provider',
          Component: lazyChunk(() => import('@tinycld/mail/settings/provider')) },
    ],
})

// derive-components.ts
export const packageSettings = deriveSettings(tinycldConfig)
// → PackageSettingsGroup[] grouped by package

// app/a/(app)/settings/index.tsx
packageSettings.map(group => group.panels.map(panel => /* render link */))
// app/a/(app)/settings/[...section].tsx
// looks up the matching panel by [pkgSlug, panelSlug] and renders panel.Component
```

The `component` subpath must resolve through the package's `package.json` `exports` wildcard (e.g. `"./settings/*": "./tinycld/mail/settings/*.tsx"`). The component must default-export — the generator imports by default name. A panel is addressed by `[pkgSlug, slug]`, so its `slug` must be unique within one registry of one manifest.

**Sidebar slots** (`manifest.slots: ['sidebar.<name>']` on the host + `manifest.sidebarContributions: [{ target, slot, component, order?, label? }]` on the contributor):

```ts
// Host: calendar/manifest.ts
slots: ['sidebar.after-calendars']

// Host: calendar/tinycld/calendar/sidebar.tsx
import { SidebarSlot } from '@tinycld/core/components/sidebar-primitives'
<SidebarSlot target="calendar" slot="sidebar.after-calendars" />

// Contributor: calendar-slots/manifest.ts
sidebarContributions: [
    { target: 'calendar', slot: 'sidebar.after-calendars',
      component: 'sidebar-contributions/booking-pages' },
]

// app/tinycld.config.ts (emitted for the contributor)
sidebarContributions: [
    { target: 'calendar', slot: 'sidebar.after-calendars', order: 0,
      Component: lazyChunk(() => import('@tinycld/calendar-slots/sidebar-contributions/booking-pages')) },
]

// derive-components.ts
export const packageSidebarContributions = deriveSidebarContributions(tinycldConfig)
// → Record<targetSlug, Record<slotName, SidebarContributionEntry[]>> (sorted)

// core/components/sidebar-primitives/SidebarSlot.tsx
const entries = packageSidebarContributions[target]?.[slot] ?? []
// renders each entry's Component under <Suspense fallback={null}>
```

The contributor must add an `exports` wildcard matching the `component` subpath (e.g. `"./sidebar-contributions/*": "./tinycld/calendar-slots/sidebar-contributions/*.tsx"`). The component is a regular React component — `<SidebarSlot>` renders contributions back-to-back with no wrapper, so the contributor owns its own heading, items, and structure. Ordering: ascending `order` (default 0), ties broken by contributor slug.

The host can also declare slots and never render them: the generator will allow that, but no contribution targeting that slot will appear — typically a sign the host's sidebar JSX is out of sync with its manifest.

For author-facing prose, link readers to the website pages: [Settings](https://tinycld.org/docs/anatomy/settings) and [Sidebar slots](https://tinycld.org/docs/anatomy/sidebar-slots).

### Setup wizard steps (`setupSteps`)

The first-run setup wizard opens for an owner or admin after the server is claimed. Core supplies four steps. A package can add its own steps with `manifest.setupSteps`:

```ts
setupSteps: [
    { id: 'address', label: 'Mail address', module: 'setup/address', order: 'a1V' },
]
```

| Field | Rule |
|---|---|
| `id` | Must match `[a-z0-9-]+`, because it appears in the URL (`/a/setup/<slug>.<id>`). The wizard stores the step as `<slug>:<id>`. |
| `label` | The name in the progress bar. Keep it short. |
| `module` | A `package.json` `exports` subpath, like `component` in `settings`. |
| `order` | Optional. A fractional-indexing key (the `fractional-indexing` library). The generator refuses a key that is not valid. Steps without `order` come last. |

**Order keys.** Core's steps use `a0` (Workspace), `a1` (Apps), `a2` (Email sending) and `a3` (Your team). Keys sort by plain character order, so `a0V` comes after `a0` and before `a1`, and `Zz` comes before `a0`. To put a step between two steps, use a key between their keys. You do not have to change other keys. If two steps have the same key, the step id decides the order.

**Module contract.** The module must default-export the step component. The component gets one prop, `next`. Call `next()` after the step saves its data. The wizard then marks the step as done and opens the next step. The module can also export these hooks. The wizard calls them on every render of every step, so keep them cheap and free of side effects:

- `useIsStepDone(): boolean | undefined` — Tells the wizard that the step is done because of real data (for example, a record exists). Return `undefined` while the data loads. If the module does not export it, the step is done only after the person clicks Continue (`next()`). Do not derive "done" from a value that a new server already has.
- `useIsStepVisible(): boolean | undefined` — Tells the wizard to show or hide the step (for example, owner-only steps). Return `undefined` while the answer loads: the wizard then does not show the step and waits before it opens the next step, so it does not skip past it. If the module does not export it, the step is always visible.

When the person skips a step, the progress bar shows it as skipped, and the wizard does not open it again when it resumes. Continue (`next()`) always moves on: if `useIsStepDone` returns `false` (or `undefined`), Continue records the step as skipped, the same as Skip. When the step becomes done later, the wizard shows it as done.

**Continue button and e2e tests.** Use `SetupContinueButton` from `@tinycld/core/components/setup/wizard/SetupContinueButton` for the step's Continue. The wizard gives the current step's container the test ID `setup-step-<slug>:<id>`, and the button has the test ID `setup-continue`. The helpers in `@tinycld/core/e2e-setup-helpers` (also in `@tinycld/core/e2e-helpers`) use these IDs: `expectSetupStep(page, stepId)`, `continueSetupStep(page, stepId)` and `continueSetupSteps(page, stepIds)`. Core's step IDs are in `CORE_STEP_IDS`. Use the helpers, not the step text, so that your tests do not fail when core changes its text.

**Back button for a step with parts.** A step that has parts of its own (for example a short sequence of screens) uses `SetupBackButton` from `@tinycld/core/components/setup/wizard/SetupBackButton` (props `onPress`, `isVisible?`). Like `SetupContinueButton`, it renders nothing where you put it: the wizard shell draws it in its footer, to the left of Continue. Leave it out, or pass `isVisible={false}`, on the first part. Its test ID is `setup-back` (`SETUP_BACK_TEST_ID` in `core/lib/setup/step-ids.ts`).

**The `setup-team` slot.** Core renders a sidebar slot on the Team step, above the invite form. A package can add content there (for example, a link to import people from another service) with a `sidebarContributions` entry that targets core:

```ts
sidebarContributions: [
    { target: 'core', slot: 'setup-team', component: 'setup/team-import' },
]
```

Core's slot names are listed in `core/lib/setup/core-slots.ts`. The generator uses that list to validate contributions with `target: 'core'`, so a wrong slot name stops the build.

**The `group-member-removal` slot.** Core renders this slot in the confirm dialog that removes a person from a group, and in the confirm dialog that deletes a group. Use it to show what the person (or the members) lose when the group access ends. Core passes `GroupMemberRemovalNoticeProps` (from `@tinycld/core/lib/groups/removal-notice`) to every contribution: `groupId`, and `userId`. `userId` is `null` when the whole group is deleted. A contribution must render nothing when there is nothing to say.

**The `member-drawer` slot.** Core renders this slot in the Settings → Members drawer, below the person's groups. Use it to add a section about that person. Core passes `MemberDrawerPanelProps` (from `@tinycld/core/lib/members/member-panel`) to every contribution: `userId`. The contribution reads its own collections and renders its own heading. Only admins see the drawer, because its screen is admin-only.

**The `group-drawer` slot.** Core renders this slot in the Settings → Groups drawer, below the members list. Use it to add a section about that group. Core passes `GroupDrawerPanelProps` (from `@tinycld/core/lib/groups/group-panel`) to every contribution: `groupId`. The contribution reads its own collections and renders its own heading. Only admins see the drawer, because its screen is admin-only.

---

## Bundler & test resolution

The pnpm workspace does the heavy lifting now — a single copy of each shared
library is hoisted (singletons like `zustand`/`yjs` resolve to one copy through
the workspace), and the `node_modules/@tinycld/*` symlinks make every member
resolvable by name. The bundler and test configs are correspondingly much
smaller.

### Metro (`metro.config.cjs`)

About 160 lines (from 388). It is essentially:

- `getDefaultConfig` + `withUniwindConfig`,
- `watchFolders` with each directory of the workspace root except the app
  shell itself, so Metro bundles sibling source living outside the app repo
  (watching the root as a whole breaks the route tree; the file says why),
- a cache key that includes the `lucide-react-native` version,
- a custom `resolveRequest` that resolves `@tinycld/app-generated/*`, the
  local `app-updater` and `editor-webview` native modules (no `node_modules`
  symlink exists for them), and `lucide-react-native/icons/<name>` deep
  imports, and then canonicalizes every resolved file to its realpath so a
  module reached through two symlinked paths loads once.

There is **no** custom `@tinycld/*` resolution, **no**
`unstable_enableSymlinks`, and **no** singleton pins — the workspace hoists one
copy of each dep. Metro's default resolver follows the workspace symlinks and
resolves each package's `.ts` / `.tsx` / directory-index mix natively.

`~/*` is **not** handled in Metro — a sibling's own Metro-loaded code imports
its package source by relative path, and core by `@tinycld/core/*`.

### Vitest (`vitest.config.ts`)

Vitest still needs explicit `@tinycld/core/*` path aliases: unlike Metro,
Vite's `exports` resolution lacks the directory-index fallback that core's
subpaths rely on. It has no dedup pins: the hoisted workspace has one copy of
each dep. Each member's `vitest.config.ts` merges this config and sets `root`
to its own dir, so its `include` globs find that member's tests. Environment is
`node`; setup is `tests/unit-setup.ts`.

### Playwright (`playwright.config.ts`)

The app shell's `playwright.config.ts` is the canonical config: the two
`webServer` entries, the `globalSetup` that seeds the fixtures, the browser
project and the reporter. Core re-exports it as
`@tinycld/core/playwright-config`. A member with e2e specs has its own
`playwright.config.ts` that spreads that config and sets `testDir` to its own
specs through the `node_modules/<package name>` symlink; it can also set a
`timeout` or its own `projects`. There is no workspace-wide config: each
member's suite is its own Playwright run.

```sh
# The suite of one member (from that member; the app shell is `tinycld/`)
pnpm exec tinycld-pkg test:e2e
pnpm exec tinycld-pkg test:e2e -- -g "title"        # Playwright arguments go after --

# Every feature member that has a playwright.config.ts, one run for each (from tinycld/)
pnpm run pkg:test:e2e

# Named spec files of one or more members, from any directory in the workspace
pnpm exec tinycld-pkg test:e2e tinycld/tests/e2e/help.spec.ts mail/tests/mail-inbox.spec.ts
```

The last form is one Playwright run for all the files: one server start, one
web export and one fixture seed. `package-scripts/src/multi-member.config.ts`
builds its config from the configs of the members that own the files. Each
member becomes a project (`mail`, or `books:<project>` for a member with its
own projects) that keeps the member's `testDir`, `timeout` and project
settings, and selects only the named files. The members share the one seeded
database. A member that starts its own servers or global setup is refused.
Give the files as paths from the current directory or the workspace root,
before any `--`. Use this form, not one command for each file or member: each
command starts the servers, builds the export and seeds again. `--skip-export`
serves the bundle of the last export; use it only when no source file changed
since then.

Playwright **owns the server lifecycle**. `pnpm run e2e:serve` clears the test
data dir, builds the web export, and serves it and the API from one PocketBase
listener on `E2E_PORT` (7200 when unset); a second instance on `E2E_PORT_2`
(7201) serves a copy of the same export for the specs that need two servers.
There is no Metro in an e2e run. Never start or kill servers manually around a
Playwright run. Off CI the config has `reuseExistingServer`, so a server that
another workspace left on those ports is tested in place of this one: check
that the ports are free first.

---

## The Go (PocketBase) server side

Two Go module boundaries, one binary:

- **App** = `tinycld.org/tinycld` (`server/go.mod`), which pulls core via
  `replace tinycld.org/core => ../core/server`, and replaces PocketBase with
  the fork vendored at `third_party/pocketbase/`.
- **Core** = `tinycld.org/core`
  (`core/server/go.mod`), exporting
  `coreserver.Register(app, Options)` plus its subsystems (`notify`, `push`,
  `mailer`, `audit`, `search`, `reports`, `automation`, … — the "Go server"
  section of `core/README.md` lists the main ones).
- **Each server-bearing sibling** = `tinycld.org/packages/<slug>`, exporting
  `func Register(app *pocketbase.PocketBase)`. Siblings require
  `tinycld.org/core` but carry **no `replace`** of their own.

### The two generated files

`server/package_extensions.go` (generated, `package main`):

```go
// Code generated by tinycld/scripts/generate.ts. DO NOT EDIT.
package main

import (
    "ganigeorgiev.com/pocketbase/pocketbase"
    contacts "tinycld.org/packages/contacts"
    mail "tinycld.org/packages/mail"
    // …one import per server-bearing sibling
)

func registerPackageExtensions(app *pocketbase.PocketBase) {
    contacts.Register(app)
    mail.Register(app)
    // …one call per server-bearing sibling
}
```

`server/go.work` (generated, gitignored) `use`s the app module, every
server-bearing sibling's `server/`, and core's `server/`. This lets the
`tinycld.org/packages/<slug>` imports resolve to sibling sources at build time
while the tracked `go.mod` stays lean.

### The decoupling seam

`server/main.go` passes `registerPackageExtensions` into
`coreserver.Register` via `Options.RegisterExtras`:

```go
coreserver.Register(app, coreserver.Options{
    // …
    RegisterExtras: registerPackageExtensions,
})
```

Core never imports any sibling, so **core typechecks and builds with zero
siblings linked.** A sibling is wired into Go only when its manifest declares a
`server: { package, module }` field — packages with no `server` field (e.g.
`google-takeout-import`) are excluded from both `go.work` and
`package_extensions.go`.

Go server hooks use SDK methods that **bypass PocketBase API rules** — they
implement authorization manually. When changing API rules on a collection,
check whether a Go hook also accesses that collection and update its filters to
match.

### Hooks inside a transaction

The batch API (`/api/batch`, which the client's `atomic()` uses) is on, and any
signed-in client can call it. It runs several record writes in one database
transaction, so every record hook of every package must be correct there.
Three facts set the rules:

- In a batch, `e.App` is the transaction. An `app` captured by the closure is
  not: it sees committed rows only, and a write through it waits for the single
  write connection that the batch holds, until the batch times out.
- A batch nests its operations. `e.Next()` of one operation returns after all
  later operations ran.
- A batch can roll back after every hook returned success (timeout, client
  disconnect, commit error).

The rules, for every hook that runs before the commit (`OnRecord*Request`,
`OnRecordCreate/Update/Delete`, their `Execute` forms):

1. **Read and write through `e.App`**, never through a captured `app`. Pass
   `e.App` to helpers.
2. **A side effect that leaves the database waits for the commit** — mail,
   push, a webhook, a background job, a file write, in-memory state. Use an
   `OnRecordAfter*Success` hook (PocketBase runs it at commit), or
   `e.App.TxInfo().OnComplete(func(txErr error) error { ... })` and act only
   when `txErr == nil`. Outside a transaction `e.App.TxInfo()` is nil and the
   effect can run at once.
3. **State kept for an after-success hook stays until the commit.** That hook
   runs after `e.Next()` returned when the request is in a transaction.

A hook that holds a process lock across `e.Next()` must not take it when
`e.App.IsTransactional()`: the transaction holds the write connection, and a
request outside it can hold the lock while it waits for that connection.

A caller with no account cannot call the batch API, and read-only mode refuses
it. An OAuth token may send a batch only as JSON, and only when every operation
in it is a record write that the token's scopes allow: the grant check reads
the operations before the batch runs (`core/server/oauth/batch_scope.go`) and
refuses the whole batch with 403 for one operation outside the scopes, for a
collection no package registered, for a route that is not a record write, and
for an `?expand=`, `?filter=` or `?sort=` in an operation's URL that reads a
collection outside the scopes (the `?expand=` rule under "Registries" below).

Test a hook in a batch with `tests.ApiScenario` against `/api/batch` after
setting `app.Settings().Batch.Enabled = true` on the test app.

### Masking a field in client filters and sorts

An `OnRecordEnrich` hook that hides a field's value changes only the copy sent
to the reader. PocketBase evaluates a client's `filter` and `sort` against the
stored column, so the reader can still test the hidden value
(`?filter=title~"x"`), order by it, or reach it through a back-relation filter
or a realtime subscription filter. Declare a field mask for each field the hook
hides, from the package's Go `Register(app)`:

```go
core.SetFieldMask(app, "<collection>", "<field>", core.FieldMask{
    Condition: `<rule expression: true when the reader may see the value>`,
    Value:     "<what the field reads as otherwise>",
})
```

In a client-supplied filter or sort of a reader who is not a superuser, the
field then reads as `CASE WHEN EXISTS(<Condition for the row>) THEN <column>
ELSE <Value> END`. `Condition` is resolved like a rule against the reader's
request; `Value` is bound (a slice or map is stored as its JSON text). The
collection rules and internal Go lookups still read the real column, and
`:each` on a masked multi-value field is refused.

The report engine and view collections read stored columns and run no enrich
hook, so core refuses both over a masked column. `reports.CheckSources`
refuses a report source with a field, or a link relation, on a masked column.
`tinycld.org/core/maskedviews` refuses a view collection whose query names a
collection with a mask and either names a masked column or uses `*` (other
than `count(*)`): the save fails (a migration included). A view saved before
the mask (an upgrade that adds a mask over a column the view reads) does not
stop the server: at the start of serving and after every collection change,
each such view is logged as an error and refused on its own. Its records API
answers 503, and its rows reach a reader with no columns (an expand from a
view that relates to it, a realtime event), until the view is saved with a
query that names only the columns it needs. Every other collection is served.
A mask registered after serving started is seen at the next collection change
or restart. Keep the condition and the
hook's decision in one place, and add a test that evaluates both for each kind
of reader (`app.CanAccessRecord(record, info, &condition)` against the Go
check) and fails on a difference. The fork side is
`third_party/pocketbase/core/field_mask_tinycld.go`.

### Registries: how core learns what a package provides

**Core must not name a package.** Not a slug, not a scope, not a collection,
not a route. The shell, `@tinycld/core` and the CLI shell build and run with
zero features linked, and a package is installable without a core change —
both hold only while core has no idea which packages exist. A line in core
that says `boards` is a core PR for something the package should own, and it
is silently wrong on every deployment without boards.

When core needs to know something about a package, the package **registers**
it from its own `Register(app)`, and core reads the accumulated set at
runtime. The registries that exist:

| Core needs to know… | The package calls |
|---|---|
| its OAuth scopes, and which collections and routes they govern | `oauth.RegisterPackage` |
| its contribution to the federated search | `search.RegisterSources` |
| its storage-bearing collections | `quota.RegisterSources` |
| which authorship FKs to reassign on offboarding | `offboard.RegisterReassignable` |
| how to move ownership a flat FK rewrite cannot settle on offboarding | `offboard.RegisterHandler` |
| which collections to audit-log | `audit.RegisterCollection` |
| how to clear its data before the nightly demo reset seeds again, for data the reset script cannot delete through the API (no owner, or records that refuse a delete). Runs in one transaction before the seeds, only where `DEMO_RESET_ENABLED` is set. A seed reads `SeedContext.mode` (`'demo'` or `'test'`) to set the demo up differently | `demoreset.Register` |
| which view collections stay live, and the collections their SQL reads | `changesignal.RegisterView` |
| which collections a stored virtual table holds (a full-text index), so a report or a view may read it | `changesignal.RegisterVirtualTable` (`fts.RegisterSync` calls it for each index) |
| which of its collections reports may read, with their fields and links (see "Report sources" below) | `reports.RegisterSource` |
| the reports it ships, published to every user (see "Shipped and saved reports" below) | `reports.RegisterShipped` |
| a package membership table that carries group grants | `groups.RegisterGrantTable` |
| join and leave events for group membership, sent after the change commits. Every listener runs, in registration order. Errors are logged, not retried; one listener's error does not stop the others. Boot sends no events, so a package reconciles its own state at boot. The event carries the app that saved the change; the registry is process global, so a listener works through `e.App`, not an app it captured | `groups.OnMembershipChange` |
| its full-text index | `fts.RegisterSync` |
| a CalDAV / CardDAV / WebDAV source | `caldav.Register` / `carddav.Register` / `webdav.Register` |
| a native automation action | `automation.RegisterAction` |
| when core's rule actions that send mail (`core:send-email`) must not send for a trigger record of its collection (e.g. mail that was sent automatically). A guard that says skip makes the action return `automation.Skip(reason)`, which run history shows as "Skipped" with the reason; a skip is not a failure. Guards run in registration order, and the first skip wins | `automation.RegisterSendGuard` |
| which of its records carry a form, and that record's built-in fields | `forms: { hosts, ui }` in the manifest; the generator emits `server/form_hosts.json`, which core's `forms` package reads |
| that an anonymous visitor of one of its screens (a share link) may read form definitions, and the rule clause that vouches for that visitor | `forms.RegisterPublicReader` |
| version snapshot/restore hooks for its drive item type | `versionhooks.Register` |
| a sink for provider delivery notifications about its own sent messages | `deliveryevents.Register` |
| how to find the one account behind most of its recent delivery failures in a window, and how to contain that account, for a caller that judges the deployment's sending (`sendercontainment.Find` reports and changes nothing; `sendercontainment.Contain` contains) | `sendercontainment.Register` |
| what to stop at once when a supervised server begins to drain (e.g. stop accepting on its own ports) | `drainhooks.OnBegin` |
| its user-facing notification events and their channels/variant | `notifications: { events }` in the manifest; core composes `notifyRegistry` from every entry at boot |
| the server notification types it sends, so each has a switch that mutes it | `notificationTypes: [{ type, label, settings? }]` in the manifest; keep it complete with a test over `serverNotificationTypes` (see the manifest table) |
| nothing: a package asks core whether the user muted a notification type. `notify.DeliverToUser` asks itself; a package that writes a notification any other way must ask first | `notify.IsMuted(app, userID, type)` |

**Mount a DAV source under the reserved `/dav` prefix** (e.g. `/dav/drive`). A
DAV `prefix` becomes a literal server route, which beats the SPA catch-all, so a
bare package slug makes the in-app route of the same name unreachable on a hard
load. `/dav` must never be a package slug. A source that moved keeps its old
path working with `Aliases` (CalDAV, CardDAV and WebDAV): each alias serves the full
protocol with hrefs under the alias, not a redirect, and `.well-known` points at
the new prefix only. Every prefix and alias is claimed in core's `davprefix`
registry, which core's CORS bypass reads. Authorization is not part of a DAV
source: core evaluates the collections' own PocketBase rules. See
[hooks.md](hooks.md).

`offboard.RegisterReassignable` rewrites every matching row to the successor in
one `UPDATE`. That is wrong for a membership table: the successor inherits every
role the leaver held, and a unique `(resource, user)` index fails the `UPDATE`
when the successor is already a member. For those tables, register a handler:

```go
offboard.RegisterHandler("calendar", func(txApp core.App, leaver *core.Record, plan offboard.Plan, actorUserID string) error {
    // Move only what the leaver solely owns; merge into an existing membership.
    return nil
})
```

`OffboardUser` calls every handler inside its transaction, in every mode
(`reassign`, `delete_my_data` and `keep`), after the reassignable FKs are settled
and before the user is anonymized. Use `txApp` for every read and write.
`actorUserID` is the admin on `/api/admin/users/offboard`, the leaver on
`/api/account/delete`, or `""` for system use. Any error rolls back the whole
offboard. Wrap `offboard.ErrInvalidPlan` to refuse the plan; both endpoints
return that as a 400 with your message. A second registration under the same
name is a no-op, and handlers run in name order. A self-delete with no plan
(`/api/account/delete` without `plan`) runs in `keep` mode: reassignable
records stay attributed to the anonymized account, but the handlers still run.

A handler must not assume a heir. In `delete_my_data` or `keep` mode with the
leaver as the actor, there is no successor and no admin. If the leaver is the
only owner of a resource other people use, refuse with a wrapped
`ErrInvalidPlan` that tells the user to transfer ownership or delete the
resource first. This is how a no-plan delete is refused while the user solely
owns shared resources; core itself names no package. A handler can also delete
what must not outlive the account (mail deletes the leaver's personal mailbox).

A package hook that grants rows from a users update
(`app.OnRecordAfterUpdateSuccess("users")`) must call `offboard.IsOffboarded(e.Record)`
and, when it is true, `return e.Next()` without granting. PocketBase runs
after-update hooks at commit, after the offboard handlers removed the leaver's
rows, so a grant there gives them back. `IsOffboarded` stays true on every later
save of the record.

The OAuth registry is the reference shape. A package declares its scopes with
consent copy, the collections each scope reads and writes, its bespoke
endpoints, and per-record route families — and nothing else in the system
carries a copy:

```go
oauth.RegisterPackage(oauth.Package{
    Slug: "boards",
    Scopes: []oauth.Scope{
        {ID: "boards:read", Label: "Read your boards and cards"},
        {ID: "boards:write", Label: "Create and modify your boards and cards"},
    },
    Collections: map[string]oauth.Access{
        "boards_cards":    {Read: []string{"boards:read"}, Write: []string{"boards:write"}},
        "boards_activity": {Read: []string{"boards:read"}}, // read-only for tokens
    },
    Endpoints: map[string][]string{
        "GET /api/boards/export":  {"boards:read"},
        "POST /api/boards/import": {"boards:write"},
    },
    EndpointPrefixes: []oauth.EndpointPrefix{
        {Method: "POST", Prefix: "/api/boards/cards/", Scopes: []string{"boards:write"}},
    },
})
```

The catalog (`scopes_supported` in the discovery document), the consent
screen's labels, and the CLI's login request are all derived from what is
registered. A scope must be in the package's own namespace (`<slug>:…`),
endpoints must live under `/api/<slug>/`, and a malformed registration panics
at boot rather than silently default-denying. A collection two packages both
claim (core's `labels`, used by mail and contacts) unions their rules. A
package pins its own CLI-reachable routes in its own tests — an unclassified
route 403s for OAuth callers only, which nothing else notices.

A token reads a related collection through `?expand=` only when its scopes
permit a direct read of that collection. On every records route (list, view,
and the create and update responses) core follows each expand path, relation
by relation and back-relations (`<collection>_via_<field>`) included, to the
collection each step returns, and applies that collection's `Read` rule. The
request gets a 403 when one step reaches a collection that the token's scopes
do not read, or one that no scope governs. Thus `expand=owner` on a package
collection needs the `profile` scope, because `owner` is a `users` record. A
package that wants a token to expand into a collection must register that
collection with a `Read` rule. A segment that names no relation is ignored,
as PocketBase ignores it.

The same rule applies to `?filter=` and `?sort=`. A path that reads a field of
a related collection (`owner.email ~ "a"`, `-boards_cards_via_board.title`)
returns no related record, but the rows that match, and their order, tell the
caller the related values. Core thus checks each collection such a path joins,
and gives a 403 when the token's scopes do not read it. A path that reads only
the relation's own id (`owner = "…"`, `owner.id = "…"`) joins nothing and
needs no more scope.

A batch operation's URL can also carry these parameters, and core applies the
same checks to each operation: one operation out of scope refuses the whole
batch with 403, before anything is written. Realtime also accepts them, and
stays closed to tokens as a whole. A session is not checked: the collection
rules alone govern it.

A report run reads collections by another path than the records API. The core
scope `reports` opens `POST /api/reports/run`, `POST /api/reports/export` and
the reads of the `reports` collection, and gives no data of its own: a run or
an export answers 403 when it selected rows from a collection that the token's
other scopes do not read (`core/server/reports/token.go`). A package thus
registers every collection that its report sources read, a view also, under
`Collections`: a report over a collection that no scope reads cannot run for a
token. A collection that only a list rule reads needs no scope, as for a
request to the records API. The collections a source names in `Watch` (those
its `Heading`, `FiscalStartMonth` and `Currency` hooks read) need a read scope
too: a run that called a hook counts them. A token runs a saved report only:
the run route refuses a draft `spec` to it. The source catalog, the param
options and the email routes of the reports stay closed to tokens.

The rule is enforced by `oauth.TestCoreDeclaresNoPackageScopes` (the
registry is empty with no features present) and by
`pnpm run check:core-isolation`, which derives the installed packages' slugs
and collections from the workspace and refuses any reference to them in the
shell's tracked runtime code. The script carries an allowlist of pre-existing
debt, each entry naming the registry that should replace it; it fails when an
entry goes stale, so the list only shrinks. Do not add to it to make a change
pass.

A package's CLI commands set the process exit code with
`tinycld.org/cli/exitcode`, never with `os.Exit`. `exitcode.New(exitcode.Usage,
err)` marks a call that is wrong before anything is sent (exit 2).
`exitcode.Classify(err)` reads the class of a client error from the error
itself: no usable sign-in is 3 (`Auth`), HTTP 403 is 4 (`Forbidden`), 404 is 5
(`NotFound`), another 4xx is 6 (`Refused`), and 408, 429, 5xx or no answer is
7 (`Unavailable`). An error with no code exits 1. The numbers are a contract
that scripts test: add a class at the end, never renumber one. The shell
answers some calls itself, before the package's command runs: a flag it
cannot parse and an unknown `--output` value exit 2. An unknown `--context`
exits 2, and a package command with no context selected exits 3. The client
resolves the context lazily, so those two are answered when the package
command makes its first request, not before the command runs. The shell's
own commands keep their exit codes.

A package command that keeps state for each context (for example a default
per server) reads the context name with `c.ContextName()` on the
`*client.Client` it gets (`cli/client/client.go`). Like the first request, the
call resolves a lazy client, so it can return the same no-context error. A
client made with `client.New` has no name and returns `client.ErrNoContextName`.
To make a client with a name (in a test, or in a command that builds its own
client), use `client.NewInContext(name, origin, store, httpClient)`.

A package command keeps its own small settings with `tinycld.org/cli/pkgconfig`:
`pkgconfig.Load(name, &v)` and `pkgconfig.Save(name, v)` read and write
`<name>.toml` in the CLI's config directory, beside core's `config.toml`. Use one
file per package. The name must match `^[a-z][a-z0-9-]{0,31}$` and must not be
`config`. A missing file leaves `v` unchanged. `Save` writes an owner-only file
through a temporary file and a rename.

### Change signals and live views

After a record of any collection is created, updated or deleted and the write
commits, core sends a message on the realtime topic `collection/<name>`. The
payload is `{}`. A client of the fork's resumable realtime receives
`{"seq":N}`. The message carries no record data. It says only that the
collection changed, and when.

Messages are coalesced per topic over 200 ms, so a batch of writes sends one.
Only signed-in realtime clients subscribed to the topic receive it. System
collections (`_otps`, `_mfas`, `_authOrigins`, `_externalAuths` and the rest)
send no signal, from a hook or from `Touch`. Any signed-in client may subscribe
to any topic, and the timing of sign-in or one-time-password writes is
information.

A live report subscribes to the topic of every collection it reads. It runs
again on a message. On the client, pbtsdb (2.1.0 and later) provides
`subscribeTopic(pb, topic, onMessage)` and the collection option `liveTopics`.

**Raw SQL sends no signal.** A write through `app.DB()` (a raw `UPDATE`, a
bulk `INSERT … SELECT`, a migration) runs no model hook. After such a write to
a collection that a report can read, call `Touch` with the app that ran the
write:

```go
if _, err := txApp.DB().NewQuery("UPDATE zoo_feedings SET grams = 0").Execute(); err != nil {
    return err
}
changesignal.Touch(txApp, "zoo_feedings")
```

Inside a transaction the signal waits for the commit and is dropped on a
rollback. `Touch` for an unknown or system collection logs a warning and sends
nothing.

**View collections.** PocketBase sends no record events for a view, so a view
is live only when it declares the collections its SQL reads. Do it from the
package's `Register(app)`:

```go
changesignal.RegisterView("zoo_fed", "zoo_animals", "zoo_feedings", "zoo_keepers")
```

`RegisterView` takes collection names, not ids, for the view and for each
source: topics and writes are matched by name. A write to any source then also
signals `collection/zoo_fed`. The client keeps
the view live with `liveTopics: ['collection/zoo_fed']`
(`...liveViewOptions('zoo_fed')` from `@tinycld/core/lib/change-signal`). List
every collection the SQL reads, including one read only in a subquery, an
`EXISTS` or a CTE: PocketBase's view parser reads only the outer FROM and
JOIN. A source may be another registered view. Pin the list in the package's
tests, after its migrations apply:

```go
if err := changesignal.CheckViews(app); err != nil {
    t.Fatal(err)
}
```

`CheckViews` compiles each registered view with SQLite `EXPLAIN` and fails
when its bytecode opens a table, or an index of a table, that the
registration does not cover. It also fails when the view or a source is
registered by an id or by a spelling other than the collection's name.

**Virtual tables.** A report or a view may read a table-valued function
such as `json_each` or `json_tree`. It holds no stored rows, so it adds no
topic. A stored virtual table, such as an FTS5 index, is different: its rows
change when its source collection changes. Map it to that collection from
the package's `Register(app)`:

```go
changesignal.RegisterVirtualTable("fts_zoo_animals", "zoo_animals")
```

`RegisterVirtualTable(table, collections...)` follows the same rules as
`RegisterView`: it takes collection names, not ids, and the list you give is
authoritative. A statement that reads the table reads those collections, so a
live report gets their topics, and a view over it must list them in
`RegisterView`. `fts` registers each index automatically, so a package with an
`fts` config has nothing to add.

Report and view SQL may read table-valued functions such as `json_each`. A
stored virtual table must be mapped, or the query is refused with an error
that names the table. Temp and attached virtual tables are covered only when
the check and the statement run in one transaction.

SQLite's bytecode does not name the virtual table it opens, so the check
reads names. When a statement opens a virtual table, every identifier in
its SQL, and in the SQL of each view it names, is compared with the stored
virtual tables in the schema of every database the connection holds (main,
temp and each attached one; temp views count too). A name inside a dbx
`{{table}}` or `[[alias.column]]` marker is read whole, as dbx quotes it.
The scan is conservative: a column or an
alias spelled like a stored virtual table counts as a read of it. A false
hit makes the statement need the mapping (or be refused); it never misses a
topic.

### Report sources

> **On `v1` (Ferrobase),** the text from here to "Test build tag" describes the
> old stack where it names Go, PocketBase, a command or an import path. The
> definition of a report (the JSON) is described here for both. On `v1`:
>
> - A package gives its sources and shipped reports with `provideReportSource`
>   and `provideShippedReport` of `@tinycld/core/server/reports/registry`. See "A
>   source of reports" in `CONVERSION.md`. A source reads no view: see "View
>   collection" there.
> - The client modules are `@tinycld/core/client/reports/…`. `ReportScreen`
>   takes `id`, not `reportId`.
> - A record panel is an entry of the slot `core.reportPanels`, of the type
>   `ReportPanelContribution` (`{ path, load }`,
>   `@tinycld/core/client/reports/lib/report-panels`). There is no
>   `reportPanels` manifest field. `tests/fixtures/packages/salesstub` has one.
> - The catalog of sources is `GET /api/core/reports/sources`. A report runs and
>   exports at `/api/<package>/reports/…`.
> - A request parameter that a rule read is `scope(query)` of the source.
>   `registerReportQuery` gives the query on the client.
> - With no new owner, the unpublished reports of a removed user stay with the
>   removed account: see "Offboard" in `CONVERSION.md`.
> - An open report does not run again at a change of data yet (G64 in
>   `FERROBASE-GAPS.md`). The app offers no PDF and no email of a report yet.

Core's report engine (`tinycld.org/core/reports`) runs reports over every
package's data. A report starts from a source and follows the source's
links. It reads only the collections, fields and links that a source
registers. Register sources from the package's `Register(app)`:

```go
reports.RegisterSource(reports.Source{
    Key:        "zoo.feedings", // "<slug>.<name>", stable
    Collection: "zoo_feedings",
    Label:      "Feedings",
    Fields: []reports.Field{
        {Key: "cost", Label: "Cost", Type: reports.Money, Aggregates: reports.SumAll, Currency: "currency"},
        {Key: "currency", Label: "Currency", Type: reports.Text},
        {Key: "fed", Label: "Fed", Type: reports.Date, Aggregates: reports.MinMax},
    },
    Links: []reports.Link{
        {Key: "animal", Label: "Animal", Target: "zoo.animals", Cardinality: reports.ToOne, Field: "animal"},
    },
    FiscalStartMonth: func(app core.App, reader *core.RequestInfo) int { return 1 },
})
```

**Union sources.** A source can read several collections of one shape as one
source: set `Parts` and leave `Collection` empty. Each part is a collection,
read under its own list rule; `Columns` maps a source key to that part's
column, and `Values` gives a field a constant on every row of the part. A key
a part does not map reads blank there. The engine writes that blank with the
affinity of the mapped column, the column the first part that maps the key
declares, by SQLite's affinity rules (a JSON column, such as a multi relation, is
numeric, as is a number or yes/no column; a text, date or single relation column
is text), so SQLite reads the union as part of the outer query and a filter on an
indexed column reaches each part's index. A key no part maps is an untyped blank.
A part that sets a text, select, number or yes/no key by `Values` decides, on
its own rows, each `eq`, `ne` or `in` of that key with a literal, and each
`not`, `and` and `or` over those (`and(eq(kind, "treat"), …)` is false on the
other parts' rows), and so the result an `if` or a `case` picks. This holds in
the filter, a group key, a lookup in either that reads the key through
`outer`, a detail column or sort key, and an aggregate's argument in a group
formula, when its `if` or `case` reads only literals and text, select, number,
yes/no or date fields of the row or of a to-one link. When that leaves a link
that only a result the part never picks reads, the run reads the rows one part
at a time and joins that link only in the parts that can pick it. The rest of
a group's formula is computed over the rows of every part and is not folded.
On any source, a value that reads only a link's key
(`[{"link": "animal"}, {"field": "id"}]`) reads the row's own single relation
column with no join when the target's list rule is empty, or names only
`@request` and `@collection` values (one answer for every row) and that answer
lets the reader see every row. It also reads the column with no join when the
target's list rule is a column rule (see the list-rule notes under "A report
runs as its reader") whose values hold every value the target's column holds,
checked through an index that leads with that column (`columnShowsEveryRow`).
Any other target rule that reads the row, a column rule with no such index, a
list of more than 500 values, a required or multiple link, and a view or union
target keep the join, so the key of a row the reader cannot see still reads
blank.

```go
reports.RegisterSource(reports.Source{
    Key:   "zoo.meals",
    Label: "Meals",
    Parts: []reports.SourcePart{
        {Collection: "zoo_feedings", Columns: map[string]string{"cost": "cost", "currency": "currency", "animal": "animal"}, Values: map[string]any{"kind": "feeding"}},
        {Collection: "zoo_treats", Columns: map[string]string{"cost": "price", "currency": "currency", "animal": "animal"}, Values: map[string]any{"kind": "treat"}},
    },
    Fields: []reports.Field{
        {Key: "kind", Label: "Kind", Type: reports.Select, Options: []reports.Option{{Value: "feeding", Label: "Feeding"}, {Value: "treat", Label: "Treat"}}},
        {Key: "cost", Label: "Cost", Type: reports.Money, Aggregates: reports.SumAll, Currency: "currency"},
        {Key: "currency", Label: "Currency", Type: reports.Text},
    },
    Links: []reports.Link{
        {Key: "animal", Label: "Animal", Target: "zoo.animals", Cardinality: reports.ToOne, Field: "animal"},
    },
})
```

- A union has at least two parts, each its own collection with a list rule
  (`CheckSources` refuses a part whose list rule is superusers only). Its
  fields name no `Column`; every field and every to-one link's `Field` is
  mapped (or, for a field, given a value) by at least one part. A link's
  `Field` must be in some part's `Columns`: a `Values` entry does not count.
- Every part that maps a key maps it to a column of the same type class: date
  and autodate are one class, text, email and url are one class, and every
  other PocketBase type is a class of its own. A constant is text for a text
  field, an option's value for a select, a finite number for a number or money
  field, `true` or `false` for a yes/no field.
- A union reads like any source: its links, links to it (a to-one relation
  that points at one of its part collections; a to-many link whose
  `BackField` some part maps: a part that maps none joins no row), record
  groups, labels, fill, param options, lookups (a sum across the parts is one
  source, one currency) and change topics (every part's collection). A
  row's id is its part record's id.
- A to-one link between two unions may follow a text column. A relation
  points at one collection, so a part cannot use one to name a row of
  whichever target part holds it. When the link's source and its target are
  both unions, a part may map the link's `Field` to a visible text column
  that holds the id of a row of one of the target's parts. Other parts of the
  same union may still map a relation. A to-many link's `BackField` must
  still be a relation. The run joins the text id to the target union's rows
  as it joins a relation (`target.id = row.<Field>`), so the target's list
  rules still apply: a row whose target the reader cannot list gets no link.
  The join names no part, so the stored id must be the id of a row of one of
  the target's parts, and ids must be unique across the target's parts
  (PocketBase's random 15-character ids are). `CheckSources` refuses a text
  link column on a source or target that is not a union, or on a to-many
  link (`"x" is not a relation field of "c"`), a hidden text column
  (`text "x" of "c" is hidden from the API`), a column that is neither text
  nor a relation (`"x" is not a relation or text field of "c"`), and a
  column that does not exist (`column "x" of "c" does not exist`). It cannot
  check that each stored id names a target row: an id that names none, or a
  row the reader cannot see, reads as no link.

- Every link declares its cardinality. A to-one link names its single
  relation `Field` on this source. A to-many link names its `BackField`: the
  single relation on the target that points back at this source. A to-one
  link between two unions may read a text id column instead (see above).
- Field types are `Text`, `Number`, `Money` (integer cents), `Date`,
  `DateTime`, `Bool`, `Select` (with `Options` for the labels) and
  `Relation`. A money field names a `Currency` text field of the same source,
  or the source sets `Source.Currency`, a function that gives one fixed
  currency for the reader (see below). A money field with neither panics
  in `RegisterSource`: the engine never adds amounts it cannot tell apart.
  A source whose money fields name a `Currency` field can also set
  `Source.Currency`. The engine then uses it only when the report reads no
  rows at all: the total, the fill records, the computed rows and the empty
  layout sections are in that currency (for example `$0.00`, not `0.00`). When the report
  reads rows, each amount is in its row's currency, and a row with a blank
  currency field has no currency.
  A field offers the aggregates in `Aggregates` (`SumAll`, `MinMax`,
  `CountOnly`); with none it can be counted. Every source also offers `id`.
- To rename or remove a field or a link, keep the old key in `Aliases`
  (`"old": "new"`). Saved reports then keep working.
- `FiscalStartMonth` (1 to 12) sets the fiscal year for the source's reports:
  the fiscal presets, `fiscalYear` and `fiscalPeriod`. A value outside 1 to
  12 counts as 1.
- `Heading` returns the name a report on this base source prints above its
  title. The result carries it as `heading` (trimmed); nil leaves it empty,
  and the shell prints the organization's name.
- `Heading`, `FiscalStartMonth`, `Currency` and `Admit` get the reader: the
  signed-in user of the read, with the request's headers and its query
  string (`@request.query`; the first value of each key). The reader is never nil and
  never a superuser. Each read of a report calls `Heading` and
  `FiscalStartMonth` one time. It calls `Currency` at most one time for each
  source, and only when the read shows or compares an amount in that
  source's fixed currency, or reads an amount of that source by its
  currency field, so that a read that finds no rows still has a currency.
  The read uses that one value everywhere. A param's options do not call `Heading`. `Validate` calls none of the three.
  The functions run with the app, not under the reader's rules. They must
  return only what that reader may see.
- The reader is read-only. The run's list rules use the same request, so a
  change to the reader changes what the whole run may read.
- `Admit` refuses a run of this source for a reader the package cannot
  serve (for example, a param it needs is missing, or names a record the
  reader cannot see). A run calls `Admit` of every source it reads before
  it reads any row. To refuse, return a `*reports.AdmitError{Status,
  Message}` (`core/server/reports/admit.go`): the endpoint answers with that
  status and message. Another error is a fault (500). nil admits every
  reader.
- To read a record for the reader, use `reports.FindViewableRecord`. It
  applies the collection's view rule. It returns `sql.ErrNoRows` when the
  record does not exist or the reader may not view it. Any other error is a
  fault, for example an unknown collection or a rule that cannot be built.

  ```go
  log := logging.ForPackage("zoo") // tinycld.org/core/logging

  Heading: func(app core.App, reader *core.RequestInfo) string {
      rec, err := reports.FindViewableRecord(app, reader, "zoo_office", officeID)
      if errors.Is(err, sql.ErrNoRows) {
          return "" // the reader may not view the office row
      }
      if err != nil {
          // A fault, but the report still runs with the organization's name.
          log.Warn("zoo office heading", "error", err)
          return ""
      }
      return rec.GetString("name")
  },
  ```
- `Watch` names the collections that `Heading`, `FiscalStartMonth` and
  `Currency` read. A run that reads this source also subscribes to them, so a
  change there runs an open report again. The start check refuses a watched
  collection that does not exist, is named by id, or is a system collection.
- `Field.TextDay` makes a `Date` field read a text column that holds a day as
  `YYYY-MM-DD`. Filters, buckets, presets and pivots treat it as a date.
  `CheckSources` refuses `TextDay` on any other type, and on a column that is
  not text.
- `Field.SameCurrencyAs`, on the text field a money field names as its
  `Currency`, names another source's currency field as
  `"<source key>.<field key>"`: the two fields hold one currency (a stored
  summary of rows and the rows themselves). A formula may then add amounts
  of the two sources. The engine checks the codes on each row: where two
  known codes differ, the amount is blank and the run adds a `mixedCurrency`
  notice. `RegisterSource` refuses a declaration on any other field, or one
  that names its own source; `CheckSources` refuses one that names no
  registered currency field, or a field that declares another.
- A `Select` field may read a text column as well as a select column. Its
  `Options` give the labels; a stored value that no option names shows as
  itself. `CheckSources` checks the options against the values only of a
  select column (a text column has none).
- A source may read a view collection. PocketBase types a bare column of the
  view's query as its source field (an autodate `created` reads as `DateTime`),
  a `CAST(… AS TEXT)` column as text, and any other computed column as json,
  which no field reads: cast every computed column a field reads, for example
  `CAST(CASE WHEN f.grams >= 500 THEN 'big' ELSE 'small' END AS TEXT) AS size`.
  A run reads the view under its list rule. Register the view's sources with
  `changesignal.RegisterView`, so an open report stays current.
- A `DateTime` field holds an instant. A date range (`between` with a
  `dateRange` param), a `date` or `asOf` param, a range's `bound`, and
  a day typed in a condition (a literal `{"value": "2026-11-14"}`, such as a
  builder filter's value) compare with it in the reader's time zone: the
  client sends `options.timeZone` (an IANA name, from `Intl`) with every run
  and `timeZone` with every param-options request, and the engine compares
  with the UTC instants of the reader's midnights
  (`x >= <first day's midnight> AND x < <midnight after the last day>`). A
  missing or unknown zone, a name of UTC itself (`UTC`, `Etc/UTC`,
  `Etc/GMT`, `GMT`) and `Local` are UTC. A condition that compares a
  `DateTime` with a `Date` column still compares in UTC. Buckets and date
  parts of a `DateTime` (`year`, `month`, a group or pivot by day)
  keep the UTC day. A `Date` field is a day and never moves. The view shows a
  `DateTime` cell as day and time in the reader's zone and names the zone
  once under the title ("Times in Central Time"); a package screen writes the
  same text with `dateTimeText(value)` from
  `@tinycld/core/reports/lib/format`.
- A path that ends at a to-one link, or at the `id` field, is a relation
  value: it carries the target source. A formula, filter or column may use it
  as a value (the linked record's id; blank when the reader cannot see it).
- A group whose column is a relation value is a record group. Its row shows
  the record's label: by default the target's first text field, else its
  first other field that is not a relation or `id`, else the source's own
  name. Set the column's `labelField` or a `groups[].label` formula to show
  another field.

When the server starts, core checks every source against the database:

- The collection and each column exist, with matching types.
- No column is hidden from the API.
- Each link follows its relation (or, for a to-one link between two unions, a
  text id column).
- The collection's list rule can be built for a reader.

A source that fails is refused: core logs it, and reports cannot use it. A
source that links to a refused source is refused too. An auth collection's
`email` column is never a field. Each record's `emailVisibility` decides who
sees it, and a report cannot apply that. Pin your sources in the package's tests, after its migrations apply:

```go
if err := reports.CheckSources(app); err != nil {
    t.Fatal(err)
}
```

A report runs as its reader, through `POST /api/reports/run`:

- Every collection it reads, in every join and subquery, is filtered by the
  reader's own list rule.
- A list rule that names no field of its own collection (only `@request.*`
  and `@collection.*`, as a rule that reads a grant row of the reader does)
  is one condition for the whole statement, and a link to the collection
  reads the linked row by its key. The exception is a comparison with every
  joined row, written with no `?`: it is checked for each row read. A column
  rule is a rule whose terms are joined by AND, where one term (the
  membership term) is `<grant> ?= <column>` (either side: `<grant>` an
  `@collection` field, `<column>` a single-value column of the row). Each
  other term is one of these:
  - a term that reads no row;
  - a filter term: plain columns of the row compared with constants;
  - at most one OR whose parts each read only such columns of the row, or
    only fields of the membership term's joined row.

  A run asks such a rule's values (the `<grant>` values of the joined rows
  that meet the terms that read no row) once, and binds them as
  `+COALESCE(<column>, '') IN (...)`. The filter terms stay plain conditions
  on the row. With an OR, the run asks a second list (the values of the
  joined rows that also meet the OR's joined-row parts), and a row passes
  when its column is in the first list and it meets the OR's row parts, or
  its column is in the second list. So the rule's joins never enter the
  statement. A list of more than
  500 values, a run that cannot ask, and a rule PocketBase writes another way
  keep the full rule (`core/server/reports/columnrule.go`,
  `columnshape.go`). Any other rule that joins and names a field of its row
  (a back-relation, an OR around the membership term, a second membership
  term, an OR part that reads the row and a joined row at once, a relation
  path or a function on the row) lists the ids the reader may see first,
  which reads every row of the collection.
- A linked row the reader cannot see leaves empty cells. Totals across a
  to-many link leave it out.
- A superuser-only rule (null) selects nothing. A report never runs as a
  superuser.
- A result lists the change-signal topics of every collection it read. A
  raw-SQL write to a source's collection must call `changesignal.Touch` (see
  "Change signals and live views" above). A saved report's run also lists two
  record-level realtime topics: `reports/<id>` (the report row, under its view
  rule) and a `report_shares/*?options=…` topic whose filter names this report
  and this reader. So the open report runs again when the report is edited,
  unpublished or deleted, or when the reader's own share is added, changed or
  removed, and never for another report's or another user's share writes. A
  draft run lists neither.

**What a report refuses.** The engine answers 400 with the problem list when
a spec breaks one of these limits. It answers 422 when the spec names a field
or link that no source has, and when an amount is too large to total (code
`amount_too_large`). It answers 408 when a run passes 10 s: filter the report
or index the column. It answers 499, and logs no error, when the client goes
away before the run ends. When a source's `Admit` refuses the reader, it
answers with the status and message of that source's `AdmitError`.

- A path follows at most 4 links, then the field. A longer path is refused.
- A to-many link counts once. A formula reads a to-many path only through
  `exists` or an aggregate column, and `with` does not apply to an `exists`
  link.
- A page cursor is tied to the report's sort keys, its viewer sort
  (`options.sort`), its group levels, its fold state (`options.expand`,
  `options.expandAll`, `options.collapse`) and the value types. A cursor from a
  report that sorts, groups or folds differently is refused. A detail or
  grouped report pages: a page holds 200 rows by default, and at most 1,000
  (`options.limit`). A grouped report (not a pivot, a layout report or a nest)
  counts its group, opening, detail and subtotal rows in document order: a
  closed group counts as its one row, and a group row and its opening row stay
  on one page. Its
  group rows page too, however many groups it has. Every page ends with the
  Total. Pivot, layout and nest reports read their group rows whole, at most
  5,000, and count their detail rows.
- A formula holds at most 32 levels and 1,000 nodes. Each formula column it
  reads counts in full, as the compiler copies it in. The filter has the same
  limit.
- A formula that combines amounts of two currency sources is refused
  ("amounts in different currencies cannot be combined"). This applies to
  `add`, `sub`, `min`, `max`, `if`, `case` and `coalesce`. Each currency
  field is a source, and so is each source's fixed `Source.Currency`, even
  when two sources give the same code. An amount combines with amounts of
  its own source, and with amounts of a source whose currency field
  declares `SameCurrencyAs` its own.
- `options.expand` and `options.collapse` each list at most 5,000 group keys.
  `options.collapse` closes groups under a level that is open by default or
  under `options.expandAll`. When `collapse` is sent (also empty), the levels
  open by default stay open and `expand` opens groups of closed levels; when
  only `expand` is sent, only its groups open.
- A layout holds at most 200 items.
- A computed row's formula holds at most 2,000 nodes after the rows it reads
  are inlined. All computed rows together hold at most 20,000 (counted for
  every cell column). If a statement hits a cap, reference fewer earlier rows
  or split the statement.
- The package slug `reports` is refused by the OAuth registry: its
  `/api/reports/` routes belong to core.

**What a report returns.**

- Pivot, nest and layout results stop at 5,000 rows and add a notice, once per
  run. A `rowCap` or `nestCap` notice gives the rows it kept in `count`. A
  `pivotCap` notice gives the pivot values it left out in `leftOut`. A grouped
  report pages its group rows instead, so it has no `rowCap` notice. A layout
  report never drops its computed rows for the cap, and it ends in those
  computed rows with no Total row.
- Money columns group by currency. A column with more than one currency is
  marked (`mixedCurrency`, `currencyCell`) and the result adds a notice. An
  amount read through a formula keeps its currency, so its totals group by
  currency too. A nested (child row) amount names its currency in
  `currencyCell`, and each child row holds it.
- A money value mixed with a non-money operand in a formula rounds to whole
  cents.
- A formula column that reads a row value outside an aggregate is blank on
  group, subtotal and total rows, where there is no single row. Wrap the value
  in an aggregate to total it.
- A posted `null` or an empty multiple-choice list for a parameter means
  unset. A filter condition on an unset parameter matches every row. `and`
  and `or` leave that condition out. A `not`, or an `exists` whose `where` is
  only such conditions, also matches every row. A parameter with a default
  takes the default when nothing is posted.
- Each entry of `params` is a parameter as the run resolved it. A date range
  gives its days in `from` and `to`, an unset one `unset: true`. A range on
  the `allDates` preset is set but has no bounds, so its entry has no
  `unset`, no `from` and no `to` (`{ "id": "period", "type": "dateRange" }`):
  read that shape as "All dates". A `between` on it matches every row, a row
  with no day too, and a `bound` of it has no value.
- A row's `kind` is `detail`, `group`, `opening`, `subtotal`, `computed` or
  `total`. An `opening` row (id `opening:<group key JSON>`) is the first row
  under an opened group whose level has `opening`; it carries only the cells
  its `cells` name, and its `section` is the group row.
  When the level's `opening` has a `labelValue` that has a value on the run,
  the row also carries `labelTemplate` (the spec's label, with `{value}`),
  `labelType` and `labelValue` (a text, a day, a number, or a bucket key such
  as `"2026-11"` with `labelType` `month`). The view formats the value as it
  formats any typed label and puts it in place of `{value}` ("Balance before
  Nov 2026"); `label` holds the same text with the raw value. With no value on
  the run the row has none of the three, and `label` is the spec's label
  without `{value}`.
- `options.sort` (`[{ col, dir }]`, at most 10) orders detail rows inside their
  groups before the spec's own sort keys; group order and running values keep
  the spec's order. A `ResultColumn` with `sortable: true` accepts it. A sort
  on a running value or percent, a child row column, an unknown column or a
  pivot report is refused under `options.sort`.
- A result column whose formula root is a percent part (`percentOfTotal`,
  `percentOfParent`, `percentOfSection`) carries `scale`, its node's `scale`
  (0 included): the places the view and the PDF and Excel exports print its
  percent at. A percent with no column `scale` (a `format: "percent"` column
  over another formula, a typed label, a param option) prints 1 place; the CSV
  holds the plain number.
- A result column may carry `heading: { value, type }` (see `columns[].heading`
  in "Fields added in version 4"); the view shows it in place of `label`. A group
  or subtotal row carries `level`: the group level, 1 for the first. Other rows
  have none. With a skipped level (`groups[].blank`) or an inlined group
  (`groups[].inline`), `depth + 1` is not the level: an inlined group's child
  rows carry its depth and its `section`, their own `level`, and keep its key
  in `groupKey`. A group row of a level whose `groups[].muted` holds carries
  `muted: true` (absent otherwise, and never on a subtotal or total row).
- A grouped result pages (`page.next`), its group rows too; running values
  continue on the next page. `page.size` is the page's detail rows. A client
  merges pages by row id and drops each earlier page's trailing total and
  computed rows (a Total inside a page's slice, one per currency
  block, stays). Core's view also holds the newest page's trailing total and
  computed rows back while it has `page.next` (`holdWholeReportRows`), so the
  Total shows only with the last page; its column measure still reads them.
- A `lookup` with `pick: "sum"` over amounts in more than one currency gives no
  value and the notice `mixedCurrency` naming its columns (and, in
  `conditions`, each condition or sort key that read such a sum, by its spec
  path; a lookup's own `where` that read one is named by its path, for
  example `columns.2.formula.where`). A cell with no value for that reason
  names no currency. A notice of more than one
  sentence gives each sentence in `parts`; a client that joins the notices of
  several pages joins their parts, so a sentence two pages share shows once.

**Fields added in version 2.**

| Field | What it does |
|---|---|
| `columns[].total` | `"recompute"` (default) totals every row the filter keeps. `"rows"`: the innermost group level computes the column from its own base rows, as `"recompute"` does; the levels above it and the Total add the cells of the rows the result shows, after `having`, per currency. A column has an aggregate when it sets `aggregate`, or its formula holds an aggregate operator, or its formula reads (`{col}`) a column that has an aggregate or is a `"rows"` column, at any depth (a lookup's `value` and `where` do not count: they read another source). A column with no aggregate adds its detail cells on the innermost level. With no groups, the Total adds the detail cells. Pivot cells follow the same rule. Layout sections add their shown rows; computed rows are unchanged. Only for number and amount columns, and not on a running value or percent. |
| `columns[].labelField` | The field of a relation column's record that its cells show. |
| `columns[].detail` | `"blank"`: the column has no cell (and no `@currency` or `@label` cell) on any detail row, nested child rows included. Group and total rows are unchanged. Such a column whose group cell is not a figure (not a number, money or percent) is group-only (`groupOnly: true` on the run's column): its cell (and its `@` cells) shows on the group row, also when the group's subtotal row follows, and the subtotal row does not carry it; a figure column keeps its cell on the subtotal row. This is a column's string member, not the spec's top-level `detail` object (`detail.label`). Refused (`columns.N.detail`) for any other value, in a report with no groups, on a pivot report, on the column that labels detail rows (the first column when `detail.label` is not set, or the column a `detail.label` of exactly `{ col }` names), and on the first column of each nest level, which labels that level's child rows. Use it on a column that reads the group's record (a `record` formula): a plain path column that is not the group key has no value on group rows, so with `"blank"` it shows nowhere. |
| `groups[].having` | A condition on the level's totals, columns and record fields. A hidden group hides its children. Refused on the first group of a layout report. |
| `groups[].label` | A formula that labels the group's row. |
| `groups[].fill` | `{ where? }` lists the target's records that have no rows, on any level, under each parent group that is open. When the first filled group is below other groups and each of those groups reads only the filled group's record, each record sits under its own parent rows only, also when no row gave the report that parent: the parent row then shows with the totals of no rows. A group reads only the record when its key is a path through the group's link, or a formula over such paths, params and values. A group with a `bucket`, an amount, or a key that mixes a select's values with other values does not. A `having` on a group above the filled group hides the fill records of a parent it hides, and shows them under a parent it keeps, also when no row made that parent. A record whose own parent key is blank sits under `(none)`, as its rows do. A `{col}` or `{record}` of a group above in the `where` then reads the record's own parent. In every other report a record sits under each open parent row the `where` admits. In a report with a `total: "rows"` column a parent adds its fill records also while it is closed, with any fill. When a run reads no row at all, the first level's fill records sit under one Total in the source's currency; a `total: "rows"` column's cell on that Total adds the rows shown, as in a run with rows, and a cell that is not money (a count) reads 0 there, as in a run with rows. A source with no currency of its own names none there, so that Total has no cells. In that case (no row at all, a source with no currency) records that name their own parents are not listed. |
| `groups[].open` | The level is open when the report opens and no expansion state is sent. |
| `sort[]` | `{ col, dir }` or `{ formula, dir }`. A formula sort key that reads a row's fields sorts detail rows only; group levels skip it. |
| `detail.label` | A formula that labels each detail row. Default: the first column. |
| `params[].optionsFrom` | `{ source, value, label \| labelFormula, order?, group?, groupOrder?, groupLabel?, where?, natural? }`: a choice param reads its options from a source, under the reader's rules. `label` is a to-one path the picker shows; `labelFormula`, in its place, is a formula over the options source's paths (and params) that gives text, so a label can join fields (`concat`, `if`, …): it reads no report column and totals nothing. The search, the chips, the header line and the order all read the label so made. Refused (400, `params.<i>.optionsFrom.label`) with both or neither; a formula that does not give text is refused at `params.<i>.optionsFrom.labelFormula`. `order` is a to-one path whose stored value orders the options (inside each group, after the group order): a blank value comes after the others, and a tie, or no `order`, goes by label, then value. `groupOrder` (with `group`) orders the groups: `{ "by": "label" }` (default) by the group's label, a number by its value; `{ "by": "declared" }` in the order the group's select field declares its options (refused unless `group` ends at a select field; a stored value no option names comes after the named ones, by label); `{ "by": "path", "path": [...] }` by the smallest value of `path` (a to-one path on the options source, bound as `group` is; it reads the field's stored value, so a select orders by its stored value, not its label or declared place; a blank text is no value) over each group's options, with groups that have no value after the others. Ties and every order end by label; the blank group is always first. The options come group by group in that order, then by `order` and label, and a page's `next` carries the group, so each page only appends. `groupLabel` (with `group`) is the text of a whole-group pick, with `{group}` where the group's label goes (`"All {group} accounts"`); absent: `All {group}`. `natural: true` orders the options by `tc_natural` of their label in place of the label's text (where the label sorts, after the group order and `order`), so "A-2" comes before "A-10"; it orders the options inside each group, and the group headings keep their plain text order; a blank label ("(none)") still comes first, equal keys go by value, and a page's `next` carries the label, so the next page compares the same key. Core's builder offers it on a text label ("List numbers in the names by value"). Refused (400, `params.<i>.optionsFrom.natural`) when the label path shows anything but text ("natural order is for a text label"); a `labelFormula` gives text, so it may always be natural. |
| formula leaf `{ record, path }` | Reads a field of a record group's record. |
| operator `lookup` | `{ op: "lookup", source, where?, value, pick? }`: from the rows of another source that the reader may see, one value (`min` by default, or `max`), their sum (`sum`: numbers or amounts; no match is empty), or the count of rows with a value (`count`: no match is 0). |
| `pivot.labelField` | The field of a link's record that a pivot over that link names its columns by. |
| `display.layouts[]` | `{ width, minWidth?, tracks, cells: [{ col, line, start?, span?, lines?, justify?, maxWidth? }] }`: an arrangement of the columns on lines. The view uses one line when the rows are at least `display.oneLine.minWidth` wide and its columns fit (each column sized by its heading and values), else the first arrangement the rows reach (its `minWidth`) whose lines fit, widest `width` first, else automatic lines. Inside a line each column gets its content's width; `span` is its share of the spare room. `minWidth` (px, for example `"600px"`): the arrangement is used only where the rows are at least that wide. A cell's `maxWidth` (px, 1 to 4000, for example `"93px"`; the text's width, the cell's padding is added) caps its column in this arrangement only: one line and the other arrangements do not read it. As `display.columns.<col>.maxWidth`, it is never under the column's least width (a figure: never under its whole value); a smaller value gives the least width. The cap limits the tracks of its cell only: it does not narrow tracks the cell shares with an uncapped cell on another line (an empty place or a column the run does not show, on another line, does not count), nor a cell alone on its line, and when every part of a line is capped the first part (the label) takes the room that is left, as a row is always filled; a column with a `%` width keeps its share. Refused (400, `display.layouts.<i>.cells.<j>.maxWidth`) when it is not a length in px of 1 to 4000. |

**Fields added in version 3.**

| Field | What it does |
|---|---|
| formula leaf `{ outer: [path] }` | Inside a lookup's `where` or `value`: the report row's value of a to-one path of the base source (a nested lookup still reads the report's row). Blank on group, subtotal and total rows. Refused outside a lookup and on a to-many path. |
| formula leaf `{ param, bound: "from" \| "to" }` | The first or last day of a date range param, as a `Date`. Blank (not unset) on an unset range or on All dates, so a comparison with it matches no row. |
| range preset `allDates` | A date range with no bounds: `between` on it matches every row, a row with a blank day included. The resolved param has no `from` or `to`. |
| range presets | A `dateRange` param takes the presets `today`, `thisMonth`, `thisMonthToDate`, `thisQuarter`, `thisQuarterToDate`, `thisFiscalYear`, `thisCalendarYear`, `thisFiscalYearToDate`, `lastMonth`, `lastQuarter`, `lastFiscalYear`, `lastCalendarYear`, `last12Months` and `allDates`, resolved against the reader's day and the source's `FiscalStartMonth`. `thisCalendarYear` and `lastCalendarYear` are January 1 to December 31 of the reader's year and of the year before; they do not read `FiscalStartMonth`. When a report's period defaults to one of them, its empty state offers "Show this calendar year" in place of "Show this fiscal year". |
| `groups[].opening` | `{ label, labelValue?, labelBucket?, cells? }`: the opening row of each opened group of the level. Each cell is a formula on the level (totals, records of this and outer groups, lookups, params) whose type and currency are its column's; not on the first column; not on a pivot's last level. A level with `opening` lets a group with no base rows open (a fill group included). `labelValue` is a formula of params and values only (as `columns[].heading`: a text, a day or a number) that the label names: `label` then holds `{value}` exactly once, with other text. `labelBucket` (`day`, `month`, `quarter`, `year`, `fiscalYear`; only on a `labelValue` that is a day, not a date-time) cuts the day to its period, so `{ label: "Balance before {value}", labelValue: { param: "period", bound: "from" }, labelBucket: "month" }` reads "Balance before Nov 2026". A value that is blank on the run (an unset param) leaves `{value}` out: only the token and the spaces around it go, so write the label so that it reads well without it ("Balance before {value}", not "Balance ({value})"). Refused (400): `{value}` in a label with no `labelValue`, a `labelValue` whose label does not hold `{value}` exactly once, or holds no other text (`groups.<i>.opening.label`); a `labelBucket` with no `labelValue`, an unknown one, or one on a value that is not a day (`groups.<i>.opening.labelBucket`); a `labelValue` that reads a row, a column or a total, or is not a text, a day or a number (`groups.<i>.opening.labelValue`). |
| `columns[].rollup` | A formula shown on group, subtotal and total rows (and layout sections) in place of the column's total; detail rows keep the column's value. Blank where it reads a value the row does not have (a group's record on the Total). With `total: "rows"` the rollup is the cell of the innermost group's rows only, and every row above them adds the rows shown under it (a blank cell adds 0; a cell that is blank for two currencies, or is in another currency than the sum's, makes that sum blank); that pair needs a group and is refused in a report with a pivot. In a report with a layout it needs a group below the section group: a section, its subtotal and a computed row that reads the section add the rows shown under it. A filled record group below a section group that reads only that record (the account's type above the account) puts each record under its own section, also a section with no row of its own in the period: the section, its subtotal and a computed row that reads it add the record's cells. A record in another currency than the report's rows makes its section blank, with a `mixedCurrency` notice. When the run reads no row at all and the source has no currency, the sections show no record and 0. Refused on a child row column, on a pivot's cell column and on a column a group level groups by with no `bucket`. |
| run `options.sort` | See "What a report returns". |

**Spec version 4.** `reports.CurrentVersion` is 4, and it is the only version a
server reads: a spec of any other version is refused (`version must be 4`), and a
saved report of another version opens Broken. Version 4 adds the column fit, read
as the CSS properties of the same names. Every column type takes every setting. A
figure (a number, amount, percent, date, datetime or yes/no column, or a first
column whose label is one) keeps its whole value: `width` and `maxWidth` never go
under the whole value, `minWidth` only widens and its three keywords (`auto`,
`min-content`, `max-content`) all mean the whole value, and `whiteSpace`,
`lineClamp`, `textOverflow` and `overflowWrap` are accepted and do nothing.

**Fields added in version 4.**

| Field | What it does |
|---|---|
| `display.oneLine.minWidth` | px. The rows are drawn on one line only where they are at least this wide (and the columns fit); below it the arrangements and automatic lines are used. |
| `display.columns.<col>.width` | A length (`12ch`, `120px`, `25%`): the column is exactly this wide. `ch` and `px` are the text's width (the cell's padding is added); `%` is the cell's whole width as a part of the line (a figure: never under its whole value). |
| `display.columns.<col>.minWidth` | `auto` (default: eight letters for text, the whole value for a figure), `min-content` (the longest word), `max-content` (the whole value), or a length (a figure: all three keywords mean its whole value). |
| `display.columns.<col>.maxWidth` | `none` (default) or a length; never under `minWidth` (a figure: never under its whole value). |
| `display.columns.<col>.whiteSpace` | `nowrap` (default: one line, ends in "…") or `normal` (the text wraps at spaces). Unless `overflowWrap: "anywhere"` is set, a wrapping column is never narrower than its longest measured word (plus 2 px for the width estimate; the measure reads the first 500 rows): a smaller `width` or `minWidth`, or a `%` that gives less, is raised to it. A `minWidth` wider than the content is kept. On web a word wider than its line is clipped, not split, unless `overflowWrap: "anywhere"` is set. |
| `display.columns.<col>.lineClamp` | 1 to 4, with `whiteSpace: "normal"`: the most lines the text wraps to (default 2). |
| `display.columns.<col>.textOverflow` | `ellipsis` only. |
| `display.columns.<col>.overflowWrap` | `anywhere` only, with `whiteSpace: "normal"` and a column of 2 or more lines (`lineClamp` absent or 2 to 4; refused with `lineClamp: 1`): a word wider than its line breaks inside the word, on web and native. The longest word then does not hold the column: its automatic least width is eight letters (never under the heading's longest word, and never more than its content's width); `width` and `minWidth` apply as on any text column. Absent: words are kept whole. |
| `display.columns.<col>.flexGrow` | 0 to 10: the column's share of the spare room on one line, the room past every column's least width. While both are below their content's width, a column with 2 gets twice the room of a column with 1, whatever their content. A growing column stops at its content's width while another growing column is still below its own, and the others share what it leaves by grow; once every growing column has its content's width, the rest is shared by grow again. A column with 0 gets at most its content's width (default 1 for text and the label column, 0 for other figures). |
| `groups[].blank` | `"skip"`: a base row whose key at this level is blank skips the level: no group row and no subtotal for it; its rows sit directly under the parent group (or layout section), one depth less per skipped level, keep their full group key (with the blank), and count in the parent's totals. Absent: a blank key forms a `(none)` group. A fill record that names its own parents (see `groups[].fill`) skips the level when its own key there is blank, as its rows do; any other fill below a skipped level fills under the parent the rows reach. Refused on the first and the last group level, on a bucketed level and for any other value. |
| `groups[].hideEmpty` | `true`: a group whose child groups are all hidden, with no shown row passed up from a skipped level, is hidden with its subtotal, as a having would hide it (a `"rows"` total above it adds nothing it did not show; a `"recompute"` total counts every row the filter keeps, the rows of hidden groups included, as with any having). Allowed on a bucketed level. Refused on the last level, and on the first group of a layout report (its sections always show). |
| `groups[].inline` | A condition on the level, read as `having` reads it (the level's totals, columns, record fields and params; an unset param matches as in `having`). A group for which it holds draws no group row, no subtotal and no opening row; its child rows take its place, at its depth, with its `section`, in its place in the order, and keep its key in their `groupKey`. The group counts as open: its children show whatever the level's `open` and the reader's expansion say, and `options.expand` and `options.collapse` keys that name it are ignored; its children open and fold as usual. A page's row count does not count it. Its rows count in the parent's totals and in the Total as before; exports and drills read the same rows. Refused (400, `groups.<i>.inline`) on the last level (a pivot's too), on a bucketed level, on the first group of a layout report (its sections always show), when the formula is not a condition, and when it reads a value of one row. |
| `groups[].muted` | A condition on the level, read as `having` reads it. A group row for which it holds carries `muted: true`, and core's view draws its label and figures in muted text (red and error figures keep their tone). Subtotal and total rows are never muted. Exports ignore it: put any words the reader needs in the label. Refused (400, `groups.<i>.muted`) when the formula is not a condition, and when it reads a value of one row. |
| `columns[].heading` | A formula over params and values, computed once per run; the result column carries `heading: { value, type }` (text, date, datetime or number), which the view shows in place of `label` (a day in the reader's short form). Absent when the heading is blank: an unset param, a null, or an empty or whitespace-only text. `label` stays the column's name, and Customize and the builder name the column by it. Refused when it reads anything but params and values (a path is refused), or is of another type: money, yes/no, a date range and a list are refused. |
| `columns[].hidden` | `true`: the column is computed (a group, sort or section key, a `{col}` read) but the result leaves it and its cells out: no heading, no cell, no Customize entry, no arrangement, no export column, not a viewer sort key. Refused on the first column, on the first column of each nest level (it labels the child rows), on a column `display.columns` or `display.layouts` names, on a column a group's `opening` names, and on a pivot's cell column. |
| `columns[].blankAbove` | The id of a group: the column totals on that group's level, the levels inside it and the detail rows; the group and subtotal rows of the levels above it, the layout sections when the group is not the first, and the Total leave the cell out (no `<col>@currency` and no `<col>@label` cell either). The run's result column carries `blankAbove: true` (a column that reads it too), and the view keeps room for the column's worst case even when every row that shows it is closed. A `{col}` read of it on those levels reads blank, so a column that reads it (also through other formula columns, in a column's formula or its `rollup`) sends no cell, `@currency` or `@label` on the group, section, computed and Total rows of those levels, and a layout computed row that reads a section is blank there too. For a figure the levels above would count twice. Refused on a pivot's cell column, with `rollup`, with `total: "rows"`, on a child-row column, and on a column a group groups by (400, `columns.<i>.blankAbove`); for a group `having`, `inline` or `muted` that reads it, directly or through formula or rollup columns, when the column's group is deeper than the condition's own group, where the column is blank (400, `groups.<i>.having`, `groups.<i>.inline` or `groups.<i>.muted`); for a `percentOfSection` whose argument is, or reads through formula or rollup columns, a blank-above column set to any group past the first, since sections are the first level (400, `columns.<i>.formula.args.0`); for a `drill` level above the column's group, on the column itself or on a column that reads it, where the drilled figure is blank (400, `columns.<i>.drill.levels.<group id>` of the drilled column); and for a group the report does not have (422 `unknown_group`, at `columns.<i>.blankAbove`). |
| `columns[].tone` | `{ when, tone }`: a cell tone. `when` is a condition on the row's level, bound as a group condition is (a row field on a detail row; a row formula with no aggregate is null above the detail rows, so a group, subtotal or Total row whose `when` reads a row field has no tone). `tone` is `warning`, `danger` or `muted`. A row for which `when` holds carries the text cell `<col>@tone` with the tone name; a row for which it does not, and every row of a spec with no tone, has no such cell, so the result of a spec with no tone is unchanged. Core's view draws the cell in `text-warning`, `text-danger` or `text-muted-foreground` (`figureTone`: a red or error figure stays `danger` over the tone; the tone comes before a muted group's tone). The PDF gives the cell the class `tone-<tone>`; CSV and Excel carry no tone (no column, no style): put the words the reader needs in a cell. Refused (400) for another tone name (`columns.<i>.tone.tone`, "a tone is warning, danger or muted"), no `when` (`columns.<i>.tone.when`, "a tone has a when: a condition"), a `when` that is not a condition (`columns.<i>.tone.when`), and at `columns.<i>.tone` on a hidden column ("a hidden column is never shown, so it has no tone"), on a write-in column ("a write-in column is blank, so it has no tone"), on a pivot's cell column ("a pivot's cell column shows as the pivot's columns, so it has no tone") and on a child row column of a nest ("a child row column has no tone"). |
| `columns[].showWhen` | A formula over params and values (a yes/no), computed once per run, as `heading` is. When it is false, the result leaves the column out as `hidden` does: no result column, no cell on any row, no Customize entry, no export column. In a `display.layouts` arrangement, a line of the root stack whose placed columns are all out (left out by `showWhen` or hidden by the reader in Customize) goes, in the heading and in each row; an out column on a line that also shows a column keeps its place as a gap, so the other cells do not move. A line the author left empty stays. A param that is unset leaves the `showWhen` out, so the column shows (as a filter on an unset param keeps every row); a blank answer is false, so it leaves the column out. A sort key, a filter, a formula or a drill that reads the column still runs. A viewer sort (`options.sort`) on the column is dropped for a run that leaves it out, not refused. Unlike `hidden`, the column may stay in `display.columns` and in a layout cell. Refused (400, `columns.<i>.showWhen`) when it reads anything but params and values ("a column's showWhen reads params and values only"), when it is not a condition ("a column's showWhen is a condition"), on the first column ("the first column labels the rows, so it is always shown and has no showWhen") and on a pivot's cell column ("a pivot's cell column shows as the pivot's columns, so it has no showWhen"). |
| `columns[].writeIn` | `true`: a write-in column (a count sheet's Counted), with no `path` and no `formula`. The result column carries `writeIn: true`, type `number` and `sortable: false`; each detail cell is null and the group, subtotal and Total rows have no cell. Core's view keeps the line of a wrapped row that holds it (`rowLayout`), so each row has its place to write in. The PDF gives each cell the class `write-in`, drawn with a rule at its bottom; CSV and Excel give an empty cell. A viewer sort on it is dropped. Refused (400, `columns.<i>.writeIn`) with a `path`, a `formula`, an `aggregate`, a `total`, a `rollup`, a `drill` or `hidden`, with a `detail` ("a write-in column is written on detail rows, so it is not blank on them"), in a pivot report ("a pivot report has no detail rows to write on, so it has no write-in column"), as the first column, as a `sort[].col` and as a `groups[].col`. Refused as a group's opening-row cell (`groups.<g>.opening.cells.<col>`, "a write-in column has a cell on detail rows only, so it has no opening cell") and as a computed layout row's cell (`layout.<l>.cells.<col>`, "a write-in column has a cell on detail rows only, so a computed row fills no cell of it"). A tone on it is refused at `columns.<i>.tone`. A column with neither a `path`, a `formula` nor `writeIn` is still refused at `columns.<i>` ("a column has a path or a formula"). |
| `columns[].natural` | `true`: a viewer sort on the column (`options.sort`: a heading press, the Sort chip of a wrapped report) orders the detail rows by `tc_natural` of the text the cell shows (a select by its option's label), so "A-2" comes before "A-10"; rows with the same key go by the cell's own value, then the row's id. An empty text is the empty key (first from low to high, after every set value from high to low) and a null (no linked record) sorts last in both directions, as without the flag. The page cursor carries the natural key, so each page starts after the last row of the page before. The PDF, CSV and Excel exports run the same request, so they keep the order. The spec's own `sort[]` is not changed by the flag: it sorts by a `natural` formula. Core's builder offers it on a text or select column that a reader can sort ("Sort numbers in the text by value"). Refused (400, `columns.<i>.natural`) on a column whose detail value is not text or a select ("natural order is for a text column"): a number, an amount, a date, a yes/no, a link, a total that is not text, a write-in column; and on a column that a viewer sort refuses ("natural order is for a column a reader can sort"): a `hidden` column, and a child row column that is not the first column of a report with a `detail.label`. |
| `columns[].blankText` | A text that a cell of the column shows where the column's own value is NULL (no linked record, a formula that gives null). The cell `<id>` stays `null` and the row carries the text in `<id>@blank`, as a tone is carried in `<id>@tone`; a row whose value is set, and every row of a spec without it, has no such cell, and the result's columns are unchanged. The engine sets `<id>@blank` only on the column's own value: a detail row's cell (a child row's too), and a group-only column's cell on its group row (a group-only column's group cell is its value: it names the group; a plain path column with no aggregate has a NULL group cell, so it reads a `record` formula to name the group). A subtotal, total, computed or opening row, and a group row's cell of any other column (a total), never has it. An empty text (`""`) is a value, not a NULL, so it does not show the text. When the column labels the detail row (`labelColumn`), the row's `label` is the text (in place of "(none)"); the cell stays NULL. A group by the column (`groups[].col`) labels the group of its NULL key with the text in place of "(none)", and that group's subtotal row "Total <text>"; the group key (`groupKey`) stays `[null]`. The value, the sort key (plain and `natural`) and the page cursor stay NULL, so a sort keeps a NULL last in both directions. Core's view (`cellDisplay`, also for a link in place of "(none)"), the PDF, CSV and Excel (a string cell) show the text. Core's builder edits it ("Text for a cell with no value"); empty, a save writes no key. Refused (400, `columns.<i>.blankText`): empty or only spaces ("a blank text is not empty"), a space at its start or end ("a blank text has no space at its start or end"), more than 40 code points ("a blank text has at most 40 characters"), on a write-in column ("a write-in column has no blank text": its NULL cell is the space the reader writes on), on a hidden column ("a hidden column has no blank text"), on a pivot's cell column ("a pivot's cell column shows as the pivot's columns, so it has no blank text"), and on a column blank on detail rows that is not group-only, a number, amount or percent ("a column blank on detail rows has a blank text only when it names the group": it has only total cells). |
| `natural` (formula) | `{ "op": "natural", "args": [<text>] }`: the text's natural order key, so a sort key formula that calls it sorts "A-2" before "A-10" (`{ "formula": { "op": "natural", "args": [{ "path": [{ "field": "name" }] }] } }`). The key folds the text as `tc_fold` does and writes each run of digits without its leading zeros as a two-digit length and the digits (a run longer than 99 digits keeps its first 99), so plain text order is number order: "A-02" and "A-2" give the same key. It compiles to the SQLite function `tc_natural`, over Go `reports.NaturalKey(text)` (exported, so a package can store the same key); a null gives null. One argument, a text result; a `lookup` value may call it. A sort from a column's heading follows it with `columns[].natural`, and a param's option list with `params[].optionsFrom.natural`; without them both stay in plain text order. Refused (400) with 0 or 2 or more arguments ("natural takes 1 values"). |
| `params[].header` | On a `choice` param (single or `multiple`, with listed `options` or `optionsFrom`): a line the document header prints under the period, with `{label}` where the picks' labels go, joined by ", " (`"{label} basis"` prints "Cash basis"; `"Teams: {label}"` with two picks prints "Teams: North 1, South 2"). Listed options come in the order of `options`. A choice from a source reads its labels from the options source under the reader's rules, as the picker shows them: the picked records first, in the options' order, then each whole-group pick by its `groupLabel` text with the group's label ("All North teams"), in the group order. A pick the reader may not list is left out. The result carries `headerLines`: one line per param with a header, in param order (`""` while the param is unset or has no pick the reader may list, which prints no line; `[]`, never `null`, when no param has one), then the lines of the spec's `header`. The PDF export does not print these param lines; its params line names each choice as its chip does. The builder keeps the header as the spec gives it and offers no editor for it, and keeps its param while the header is there. Refused (400, `params.<i>.header`) on any other param type, without `{label}`, and over 200 characters. |
| `header` | `[{ text, value }]`: lines the document header prints after the `params[].header` lines. `text` holds `{value}` exactly once, in at most 200 characters; `value` is a formula of params, values and lookups (a lookup reads its source under the reader's rules), computed once per run, of a text, day, number or amount type. The run writes the value into `text` as an export writes a cell of its type (an amount with its currency: `"Floor: {value}"` prints "Floor: $2,000.00") and adds one entry per line to `headerLines`, after the param lines; a blank value (an unset param, a lookup with no row, a source the reader may not see) gives `""`, which prints no line and keeps the index of the lines after it. The view draws each line as `report-header-param-header-<i>`. The PDF and Excel exports print each line that is not blank under the period; the CSV has no header lines. The builder keeps the lines as the spec gives them and offers no editor for them, and keeps a param a line reads. Refused (400, at `header` when it is not a list of `{ text, value }` objects, else at `header.<i>.text` or `header.<i>.value`): a text without `{value}` exactly once or over 200 characters, a missing value, a value that reads a row field, a column, a total or a group record, and a value of any other type (yes/no, date-time, select). |
| `emptyText` | Optional. The report's own text for a run with no rows: the view (`emptyMessage`, `report-empty-message`) and the PDF and Excel exports print it in place of "No rows" and "No rows for <period>". The empty state's actions (Clear filters, the wider period) are unchanged. A spec without it saves no key. Refused (400, `emptyText`) when it is only spaces or over 120 characters. The builder keeps it as the spec gives it and offers no editor for it. |
| `noTotal` | Optional, `true`: the run ends in no `Total` row (one per currency), for a report whose sum over all rows means nothing; group, detail and subtotal rows are unchanged, and a run over no rows has zero rows, so the view and the PDF and Excel exports show the empty text. A layout report has no `Total` row either way. A spec without it saves no key, so its JSON is unchanged. The builder keeps it as the spec gives it and offers no editor for it. |
| `layout[].within` | On a computed row: the id of a section earlier in the layout. The row is emitted after that section's rows and before its subtotal, at depth 1, only while the section is open, with `section` naming the section's group row; it never opens. A section with a within row can always open, also when a deeper level's having hides every one of its own rows. The section's group row and subtotal add it, and a later row's `{ subtotal: <section> }` reads the total with it (and with every within row of that section before the reader). Its formulas read lookups, params, values, earlier computed rows and other sections; reading its own section is refused. |
| `layout[].cells` | On a computed row: `{ <col id>: formula }`, the row's cell in that column (same leaves as `formula`). A number column it does not name takes `formula`; with no `formula` that cell is blank. A row with neither is refused, and so is a cell on the first column, a non-number column or a pivot's cell column. A **derived column** (a formula column with no aggregate or rollup that reads only `{col}`, `{param}`, values and scalar operators) is computed on every computed row, and on a section total that holds a within row, from that row's own cells. Any computed row, top-level or within, may read `{param}`. |
| `columns[].formula` `percentOfSection` | `{ op: "percentOfSection", args: [{ col }], subtotal, scale }`, in a layout report: the row's value of a numeric column (the engine accepts a number, amount or percent column, not a yes/no one; the builder offers number and amount) ÷ the total of that column in the layout section `subtotal` names × 100, at `scale` places, half away from zero; the column prints at `scale` places (its result column's `scale`), and so does a `percentOfTotal` or `percentOfParent` column. Type percent. Every detail, group, subtotal, section and computed row divides its own cell; a section's total is read with its `within` rows, also when the section is folded. On a pivot report the argument is the row's total across the pivot. Each currency divides by its own section's total; a total of 0 or blank gives no figure; an opening row stays blank. It is a column's whole formula and no other formula reads that column. Refused outside a layout report, when `subtotal` names no section (422 `unknown_subtotal`), when the argument is not a `{ col }` of a numeric column (a yes/no column is refused), inside any other operator, on a column with `aggregate`, and on a pivot's cell column; `subtotal` on any other operator is refused. |
| `pivot.range` | The id of a `dateRange` param. When the param resolves to both bounds, the pivot has one column for every bucket its `from`..`to` touches, in order, whether or not a row falls in it (a sum reads 0 there; min, max and average stay blank), at most `maxColumns`, then the `pivotCap` notice with the count left out in `leftOut`. A row outside the range counts only in the cell column. On All dates, or with no `range`, the columns are the buckets that have rows. Refused when the param is unknown (422 `unknown_param`) or not a `dateRange`, on a pivot with no `bucket`, and on a pivot not over a date. |
| `pivot.order` | `"spec"`: the result keeps the spec's column order and puts the pivot columns just before their cell column, which follows them as the row's total. Absent: the pivot columns come after every column. Refused for any other value and when the cell column is the spec's first column. |
| `columns[].pivot.labelType` | On a bucketed pivot column (and as `labelType` on a bucketed group row and its subtotal): `month`, `quarter`, `year`, `fiscalYear` or `day`, with the raw key in `labelValue` (`"2026-01"`, `"2026-Q1"`, `"2026"`, the fiscal year's end year as a number, `"2026-01-05"`). `label`, `pivot.key` and the group key stay the raw key; the view writes it in words (English): "Jan 2026", "Q1 2026", "2026", "FY 2026", the short day. These types are never a field's type. |
| `columns[].drill` | `{ report, levels, pivotCells? }`: a figure of this column opens the shipped report `report` (a key of the report's own package) filtered to the figure's rows. `levels.<group id>.<param id>` gives each target param's value on that level's group and subtotal rows: a formula (`groupKey` reads a level's group value; a relation reads as its id), `{ "range": { "from": …, "to": … } }`, `{ "group": <formula> }` (a whole group of the target's `optionsFrom.group`), or `{ "param": "<id>" }` (the value the reader ran, copied). `pivotCells`, on a pivot's cell column only, lays values over the level's for each pivot cell; there `{ "pivotBound": "from" \| "to" }` is the cell's first or last day, cut to the pivot's range. A blank value leaves that figure with no target. Not on the first, a hidden or a percent column. The result column carries `drill: { reportId, title }` and each group or subtotal row of a drilled level `<col>@drill` (the target's params in the run request's form; with `pivotCells`, also `<col>.p<j>@drill` for pivot cell `j`), only for a reader who may view the target. |
| `detail.open` | A text formula: the app path a detail row opens, for example `concat("<slug>/entries/", [id])`. It must start with the report's package slug and a `/` and hold only letters, digits, `-`, `_` and `/`; any other value gives that row no link (logged once per run). A relation inside it reads as its record id. Not on a pivot report. Detail rows carry `open`. |

`<col>` is a spec column id. A pivot's cell columns (one per pivot value) all take
the fit of their spec column.

A param of type `amount` holds cents and a currency. Where it meets an amount
whose code is known and differs, a value made of both (or a ratio of two
amounts in two codes) is blank for two currencies: it shows no code, a total
over it is blank, and the run adds a `mixedCurrency` notice. An amount with no
code is not a second currency. A multiple choice param
may hold a whole group as `{"group": "<value>"}`; the server expands it under
the reader's rules at run time. Report option lists and group keys bind as one
JSON parameter, so there is no SQL variable limit on them.

For example, a chart of accounts source (`zoo.accounts`) whose `type` select
declares its options as asset, liability, equity, income, expense lists an
Accounts filter's groups in that order, not A–Z:

```json
{
  "id": "accounts",
  "type": "choice",
  "multiple": true,
  "optionsFrom": {
    "source": "zoo.accounts",
    "value": [{ "field": "id" }],
    "label": [{ "field": "name" }],
    "group": [{ "field": "type" }],
    "groupOrder": { "by": "declared" },
    "groupLabel": "All {group} accounts"
  }
}
```

To order the types by a number the source keeps instead, use
`"groupOrder": { "by": "path", "path": [{ "field": "sort" }] }`.

To label each account "1000 Business Checking" (the name alone when the
account has no number) and list the accounts by number, give a `labelFormula`
in place of `label`, and an `order` path:

```json
"optionsFrom": {
  "source": "zoo.accounts",
  "value": [{ "field": "id" }],
  "labelFormula": { "op": "if", "args": [
    { "op": "isEmpty", "args": [{ "path": [{ "field": "number" }] }] },
    { "path": [{ "field": "name" }] },
    { "op": "concat", "args": [
      { "path": [{ "field": "number" }] }, { "value": " " }, { "path": [{ "field": "name" }] }
    ] }
  ] },
  "order": [{ "field": "number" }]
}
```

For example, a ledger of lines (`zoo.lines`) grouped by account shows each
account's number on the account's row and leaves it out of the opened lines,
which the memo labels:

```json
{
  "version": 4,
  "source": "zoo.lines",
  "columns": [
    { "id": "name", "path": [{ "link": "account" }] },
    {
      "id": "no",
      "label": "No.",
      "formula": { "record": "byAccount", "path": [{ "field": "number" }] },
      "detail": "blank"
    },
    { "id": "debit", "path": [{ "field": "amount" }], "aggregate": "sum" }
  ],
  "groups": [{ "id": "byAccount", "col": "name" }],
  "detail": { "label": { "path": [{ "field": "memo" }] } }
}
```

**Param options.** `POST /api/reports/param-options` reads one page of a
choice param's options for a draft `spec` or a saved `reportId` the caller can
view. It sends `param`, and optionally `search`, `group`, `after`, `limit`
(default 50), `params` and `today`; `values` instead asks for the labels of
those values alone. It answers `options`, `groups` (with the first page only),
`groupsCut` and `next`. It reads under the reader's list rules and writes
nothing.

### Shipped and saved reports

People save reports in core's `reports` collection and share them through
`report_shares`, with users or groups, as viewer or editor. A share gives the
design only: each reader runs the report with their own rights. An admin can
publish a report to every user except guests.

A package ships its own reports as published reports. Register them from the
package's `Register(app)`:

```go
reports.RegisterShipped(reports.Shipped{
    Key:         "zoo.feed_costs", // "<slug>.<name>", stable
    Title:       "Feed costs",
    Description: "Every feeding's cost",
    Spec:        json.RawMessage(feedCostsSpec),
    Revision:    1,
})
```

- When the server starts, and when an admin is saved, core creates each
  shipped report that is missing. The first admin (the oldest owner, else
  the oldest admin) owns and publishes it. A fresh install gets its shipped
  reports when the setup wizard creates the first owner.
- Raise `Revision` whenever `Spec`, `Title` or `Description` changes. At the
  next start, core replaces the stored report's spec, title and description.
  It keeps the owner, and keeps the report unpublished if its owner
  unpublished it.
- A shipped spec that does not validate against the sources is logged and
  skipped. Pin the spec in the package's tests: call `reports.CheckSources`,
  then `reports.Load` and `reports.Validate`.
- Set `Unpublished: true` for a report only some people should see. Core
  creates it unpublished and never publishes it, also on a new revision. The
  package shares it itself: bind `app.OnRecordAfterCreateSuccess("reports")`
  and add `report_shares` rows for each new row with the package's
  `shipped_key` (the `app.Save` in `ReconcileShipped` fires this hook), and
  reconcile again when the server starts, after `ReconcileShipped`, to cover
  reports that already exist. Both run for one report, so the share code must
  be idempotent: add only the shares that are missing. Core has no share API
  for this.
- A drilled figure (`columns[].drill`) opens its target beside the report in a
  480 px panel (`DETAIL_PANEL_WIDTH`) when the window is 1360 px or wider
  (`DETAIL_PANEL_MIN_WINDOW`, `@tinycld/core/lib/detail-surface`), else as its
  own screen with `from=<source id>`, whose back link names the source. The
  panel's state is in the source's URL (`d=<target id>` and the target's
  options under the `d.` prefix), so a reload keeps it; a copied link never
  holds it. A target the reader may not view gives plain figures.
- A detail row's record (`detail.open`) can open beside the report in the
  same 480 px panel. Declare the panel in the manifest:
  `reportPanels: [{ path: 'history', component: 'components/history/Panel' }]`.
  A row whose `open` is `<slug>/<path>/` and at least one more segment opens
  in the panel when the window is 1360 px or wider and the screen hosts a
  panel; the component gets `ReportPanelProps` (`{ segments }`: the segments
  after `<slug>/<path>/`) and names the record with `usePanelTitle(title)`
  (both from `@tinycld/core/reports/hooks/usePanelTitle`; outside the panel
  the hook does nothing). Below 1360 px, and on a phone, the row pushes the
  path as before, so the package also serves the path as a screen, usually
  with the same component. The panel's header has **Open as full screen**
  (pushes the path), ✕ and Escape. Its state is in the source's URL
  (`dr=<app path>`), so a reload keeps it; a copied link never holds it. A
  drill and a record share the side: opening one closes the other, and
  Customize closes both. The pressed row is marked (`aria-selected`).
- A shipped report cannot be deleted while the package ships it. The
  server answers "This report ships with a package. An admin who owns or
  edits it can unpublish it instead." Only an admin with update access (the
  report's owner or an editor) can change `published`.

A source, link or field can disappear when a package is upgraded or removed.
Saved reports then cannot run: a run answers 422 and names the missing part.
At every start, core marks each such report (`reports.broken`); in dev it
logs each one with its owner. To list them with their owners:

```sh
tinycld reports validate
```

It exits non-zero when a saved report is broken or a report source is
refused. Keep an alias for every renamed field or link (see "Report sources"
above), so saved reports keep working.

When a user is offboarded, each offboard mode settles their reports:

- Reassign: every report goes to the successor.
- Delete: each unpublished report is deleted with its shares.
- Keep: each unpublished report stays with the anonymized account.

In every mode, a published or shipped report goes to the heir and is never
deleted. The heir is the successor, else the admin who offboards the user,
else the first admin. When no heir exists, the offboard is refused and
nothing changes.

#### Report e2e helpers

A package's e2e drives the hub and core's report view with `hubRow`, `rowOf`,
`cellOf`, `pressToolbar` and `chooseParamOption`, all from
`@tinycld/core/e2e-helpers`. No helper opens the hub: core's navigation has no
entry for it, so the spec presses the package's own link to it.

#### Linking to a package's reports

Core's Reports hub is at `/a/reports`. Core's navigation (the rail, and **More**
on a phone) has no entry for it: a package that has reports links to it. To show
only your package's reports and report sources (for a sidebar "Reports" entry),
link to it with your slug:

```ts
openPage(orgHref('reports', { package: '<slug>' }))
```

The hub then lists, in one list with no tabs, every saved report the reader can
open whose source key starts with `<slug>.` (their own, shared with them, and
published), and offers only those sources — so give every source a key that starts
with your slug. The builder reads
the sources from `GET /api/reports/sources` (signed-in users, not API tokens): each
source's fields with their types and aggregates, and its links. It shows no record
data.

#### Drawing a report on a package's own route

A report opened on core's route (`/a/reports/<id>`) leaves the package: its sidebar
goes. To keep a report inside the package, draw core's report view on a route of
the package and pass that route as `basePath`:

```tsx
import { ReportScreen } from '@tinycld/core/reports/screens/ReportScreen'

// screens/reports/[id].tsx of the package `<slug>`
export default function PackageReport() {
    const { id } = useLocalSearchParams<{ id: string }>()
    return <ReportScreen reportId={id} basePath="<slug>/reports" />
}
```

With `basePath`, a drill to another report opens `<basePath>/<id>`, Back from a
drilled report returns to `<basePath>/<id>` of its source, a copy saved with **Save
as** opens `<basePath>/<newId>`, and Back with no history opens `<basePath>`. The
package owns both routes: `<basePath>/[id]` and `<basePath>` (a screen of the package,
for example its own list of its reports). **Edit** opens the builder on the current
route (`?edit=1`), so the screen must stay mounted while the reader edits: do not
unmount it on a failed reload of a list. **New report** and the copied share link
are core's routes; register your routes (below) so that they open in the package.

#### Client report registries

`@tinycld/core/reports/lib/report-hosts` (`core/reports/lib/report-hosts.ts`) holds
three client registries. Each is keyed by a prefix, and each `register…` call returns
a function that removes the entry. Core never names a package in them.

- `registerReportRoutes(sourcePrefix, { report, newReport })` — for a package that
  draws its reports on its own routes. `report(reportId)` and `newReport(sourceKey)`
  return the package's paths (without the org prefix). Then:
  - The hub (`useReportsHub.ts`, through `withoutHosted` and `isHostedSource`) lists
    no saved report and no source whose key starts with the prefix. These reports
    open in the package, inside what the package's route scopes.
  - Core's report route (`/a/reports/<id>`) and New report route move to the
    package's routes (`HostedRedirect` in `ReportScreen.tsx` and
    `NewReportScreen.tsx`). So a copied share link, which is a core URL, opens in
    the package. Only core's own route moves: a screen drawn with a `basePath` does
    not.
- `registerReportQuery(sourcePrefix, getter)` — for a package whose report rules read
  a request param that it owns (for example, a param that picks which of its records
  the reader sees). Core adds the getter's params to every report call on such a
  source (a run, a param's options or labels, a record picker) and keys its caches
  by them. On the server, the source's rules and its `Admit` read them as
  `@request.query`.
- `registerOpenTarget(pathPrefix, rewrite)` — rewrites a row's open target
  (`detail.open`) under the package's route prefix (its first path segment). The
  server builds the target and cannot know what only the client knows, for example
  a part of the route that names the reader's current scope. Core applies the
  rewrite wherever it opens a target as a screen or a link. It is keyed by the
  target, not by the source, because core also opens targets where the source is not
  known (the record panel's Open as full screen).

### Test build tag

The Go tests run with `go test -tags no_ui ./...` (the "Go test" step of
`.github/workflows/ci.yml`; run it from `server/` by hand) so PocketBase's admin
UI route registration is skipped during tests (PB v0.37+ panics on duplicate route
registration across test scenarios that share an app). The shipped binary is
built **without** `no_ui`, so the admin UI ships in production.

---

## Cross-package coupling

Siblings must not depend on each other. When a feature in one package depends
on another being present (e.g. the takeout importer wants to import mail data
only if mail is linked), use the runtime package registry:

```ts
import { usePackages } from '@tinycld/core/lib/packages/use-packages'

const packages = usePackages()
const mailAvailable = new Set(packages.map((p) => p.slug)).has('mail')
```

Do **not** add a hard `@tinycld/mail` import to the dependent package — that
makes the dependency load-bearing at compile time and breaks core's lean-shell
guarantee (a fresh clone must typecheck with zero feature packages linked). If
a package genuinely needs a type from another, declare a minimal local
interface and tolerate the schema's absence at runtime.

The `dependencies` manifest field is **not** a compile-time import — it only
orders seed execution.

The same rule applies with more force to core itself: **core must not name a
package.** See [Registries: how core learns what a package
provides](#registries-how-core-learns-what-a-package-provides).

A package may set a sign-in notice (`useSignInNoticeStore` from
`@tinycld/core/lib/stores/sign-in-notice-store`) before it routes an
unauthenticated user to sign-in; the login form shows it and clears it after a
successful sign-in.

---

## Development loop & where to edit

```sh
# Clone the feature siblings you want next to the app shell, then:
cd ~/code/tinycld                   # workspace root
pnpm install                         # links members + runs the generator

cd ~/code/tinycld/tinycld           # other commands run from the app shell
pnpm run dev                         # packages:generate, then Expo + PocketBase
pnpm run checks                      # biome + tsc + check:core-isolation + check:fork-drift
pnpm run test                        # vitest for the app shell
pnpm run pkg:test:unit               # vitest across every present member
pnpm run test:e2e                    # playwright for the app shell's own specs
pnpm run pkg:test:e2e                # playwright for every feature member, one run for each
pnpm exec tinycld-pkg test:e2e tests/e2e/help.spec.ts ../mail/tests/mail-inbox.spec.ts   # named spec files of any members, one run
pnpm run test:server                 # HTTP smoke test of core's server API (scripts/test-server-api.ts)
(cd server && go test -tags no_ui ./...)   # Go tests (no_ui build tag)
```

Where changes go:

| Change | Repo to edit |
|---|---|
| A feature's behavior | that sibling repo (`mail/`, `calc/`, …) — commit & push there |
| Shared lib / UI / providers | `tinycld/core/` (`@tinycld/core`, nested in the shell repo) |
| Bundler config, scripts, generator, `app/` tree, provider wiring | `tinycld/` (app shell) |

**Never commit generator output.** These paths are gitignored and regenerate
on every `packages:generate`:

- `tinycld/lib/generated/` (incl. its `package.json` for `@tinycld/app-generated`,
  `tinycld-config.ts`, `package-help.ts`, `package-icons.ts`,
  `report-panels.ts`, a `<slug>-api.ts` per package with `payloads`,
  `uniwind-sources.css`)
- `tinycld/tinycld.config.ts` and `tinycld/tinycld.seeds.ts`
- generated app routes under `tinycld/app/a/(app)/<slug>/**` and the
  generated public routes under `tinycld/app/p/<slug>/`
- `tinycld/server/pb_migrations/` + `tinycld/server/pb_hooks/` (symlinks),
  `server/package_extensions.go`, `server/go.work`, `server/go.work.sum`,
  `server/bundled-packages.json`, `server/ports.json`,
  `server/automation_defs.json`, `server/form_hosts.json`,
  `server/pb_migrations_owner.json`
- `tinycld/cli/cli_extensions.go`, `cli/go.work`, `cli/search_slugs.go`
- `tinycld/core/types/pbSchema.ts` and `pbZodSchema.ts` (regenerated from the
  on-disk PocketBase migrations every install — the source of truth)

(The `node_modules/@tinycld/*` symlinks are also local-only state, created by
`link-members.ts` — never `git add` them. The app-owned route dirs
`app/a/(app)/settings/`, `app/a/(app)/help/`, `app/a/(app)/admin/`,
`app/a/(app)/reports/`, `app/p/oauth/` and `app/p/forms/`, plus
`app/a/(app)/_layout.tsx` and `app/p/_layout.tsx`, are tracked via `.gitignore`
carve-outs despite living under a gitignored tree.)

---

## See also

- Root `CLAUDE.md` — condensed repo-layout overview Claude reads during dev.
- `CONTRIBUTING.md` — code style, data-query conventions, Zustand/form rules.
- https://tinycld.org/docs — task-framed docs for human contributors.
