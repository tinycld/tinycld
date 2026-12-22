# @tinycld/core

The shared runtime + UI library for the TinyCld ecosystem. A nested member
at `tinycld/core/` inside the `tinycld` app shell repo — its own package,
imported as `@tinycld/core`.

It exposes the app-facing surface of core via `@tinycld/core/*` subpaths:
`~/lib/*`, `~/ui/*`, `~/components/*`, `~/types/*`, `~/file-viewer/*`, `~/reports/*`, the top-level
`Providers`, and the runtime package modules under `lib/packages/`, which the
app consumes from the generated `tinycld.config.ts`:

- `config-types` — `PackageEntry` and `definePackageEntry`, the typed shape of a `tinycld.config.ts` entry.
- `types` — `PackageManifest` and the manifest blocks it carries (terms, ports, report panels, `notificationTypes`).
- `derive-automation` — the automation trigger/action catalog from each package's definitions.
- `derive-components` — package sidebars, providers, settings panels, sidebar contributions and notification settings (`deriveNotificationSettings` / `packageNotificationSettings`: the component a package shows under a notification type's switch).
- `derive-form-hosts` — the form hosts of core and of each package, with their lazy-loaded UI.
- `derive-seeds` — the seed list, ordered by package dependencies.
- `derive-stores` — `buildPackageStores`, the pbtsdb collections each package registers.
- `provider-loader` — loads the package providers and caches them.
- `registry-predicates` — the `pkg_registry` status values that mean "live", and the query predicate built from them.
- `server-notification-types` — Node only, for package tests: reads the notification types a package's Go server sends, so a test can compare them with the manifest's `notificationTypes`.
- `resolve-panel` — finds the contributed panel for a `/settings` URL's package and panel segments.
- `static-registry` — maps config entries to the registry shape `usePackages()` returns.
- `terms-state` — pure functions that compute the terms state of each package from its registry rows.
- `use-package-terms` — hooks that read the terms state and record an owner's accept or decline.
- `use-packages` — `usePackages()` / `usePackage(slug)`, the runtime list of live packages.

The Go side (`server/`, module `tinycld.org/core`) provides `coreserver`,
the server subsystems and core's PocketBase migrations (see
[Go server](#go-server) below).

## Layout

Core is nested inside the `tinycld` shell repo (at `tinycld/core/`); feature
packages are sibling repos under the same workspace root. Assemble the
workspace with `@tinycld/bootstrap`, not by cloning repos by hand:

```sh
mkdir ~/code/tinycld && cd ~/code/tinycld
npx @tinycld/bootstrap@latest --assemble-only --with contacts
pnpm install
```

## Public surface

Consumers import core through the `@tinycld/core/*` subpaths declared in
`package.json` `exports`:

| Subpath | What it provides |
| --- | --- |
| `@tinycld/core` | top-level `index.ts` re-exports |
| `@tinycld/core/lib/*` | runtime helpers (pocketbase, mutations, errors, store, org-routes, the `packages/` derivation modules, …) |
| `@tinycld/core/ui/*` | Gluestack + Uniwind UI primitives (forms, menu, dialog, sheet, popover, …) |
| `@tinycld/core/components/*` | shared React components |
| `@tinycld/core/types/*` | schema types (`pbSchema`, `pbZodSchema` — generated from applied migrations) |
| `@tinycld/core/file-viewer/*` | file preview/icon helpers |
| `@tinycld/core/reports/*` | the reports UI: screens, components, hooks, stores and client lib |
| `@tinycld/core/Providers` | the top-level `Providers` component |
| `@tinycld/core/tsconfig.package-base.json` | the base tsconfig that each member's `tsconfig.json` extends |
| `@tinycld/core/uniwind-types` | the uniwind theme type augmentation |
| `@tinycld/core/types/editor-webview` | ambient type of the app shell's `editor-webview` native view |
| `@tinycld/core/types/react-native-dataset` | adds `dataSet` to React Native `ViewProps` |
| `@tinycld/core/lucide-icons` | ambient type for `lucide-react-native/icons/<name>` deep imports |
| `@tinycld/core/vitest-config` | re-export of the app shell's canonical vitest config |
| `@tinycld/core/playwright-config` | re-export of the app shell's canonical Playwright config |
| `@tinycld/core/e2e-helpers` | re-export of the app shell's e2e helpers (`login`, `navigateToPackage`, …) |
| `@tinycld/core/e2e-setup-helpers` | Playwright helpers for the first-run setup wizard |

### Sidebar primitives

`@tinycld/core/components/sidebar-primitives` exports the building blocks every feature package uses to compose its sidebar:

- `SidebarNav` — scrollable outer container.
- `SidebarActionButton` — primary action at the top (e.g. "Compose", "+ Create").
- `SidebarItem` — clickable row with icon/label/optional color dot.
- `SidebarHeading` — section title with optional action button.
- `SidebarDivider` — visual separator between groups.
- `SidebarSlot` — extension point. A host package renders `<SidebarSlot target="<own-slug>" slot="<name>" />` at the insertion point; other packages target that `(target, slot)` pair via `sidebarContributions` in their manifest. Contributions are wired statically by the generator and rendered under `<Suspense>`. See [Sidebar slots](https://tinycld.org/docs/anatomy/sidebar-slots).

## Go server

The Go side is module `tinycld.org/core` (`server/`). It exports `coreserver`
and core's PocketBase migrations under `server/pb_migrations/`, plus one Go
package for each subsystem. The main ones:

- Auth and accounts: `mfa`, `passkey`, `oauth`, `nativeauth`, `guestauth`, `authidentity`, `useraccount`, `offboard`, `groups`.
- Notification and mail: `notify`, `push`, `mailer`, `maildomains`, `deliveryevents`.
- Data and search: `search`, `fts`, `reports`, `automation`, `forms`, `webforms`, `audit`, `quota`, `realtime`, `sharelink`.
- DAV: `caldav`, `carddav`, `webdav`.
- Files and documents: `textextract`, `thumbnails`, `render`, `pdfrender`, `yjsdoc`.
- Operations: `backup`, `pkgbuild`, `autoupgrade`, `demoreset`, `classifier`, `pkgterms`, `logging`, `versionhooks`.

The `server/` directory lists every package.

## Development

Core is typechecked + unit-tested as a workspace member — there is no separate
build. Run `pnpm install` from the **workspace root** (`~/code/tinycld/`) to link
members and run the app generator (postinstall). Then run core's unit tests with
either command:

```sh
cd tinycld && pnpm run test                  # app shell + core suite
cd tinycld/core && pnpm exec tinycld-pkg test   # core only
```

Members import core source directly via the `@tinycld/core/*` path alias
(resolved by the app's tsconfig `paths` for typecheck, the
`node_modules/@tinycld/core` symlink for Metro, and vitest aliases for tests).

Core's own `tsconfig.json` carries self-referential `@tinycld/core` /
`@tinycld/core/*` path aliases plus the `@tinycld/app-generated/*` alias and the
uniwind type augmentation, so `tsc -p tsconfig.json` typechecks core standalone.

## License

[AGPL-3.0-only](./LICENSE) — © Nathan Stitt and the TinyCld contributors.
