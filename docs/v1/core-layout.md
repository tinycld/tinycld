# The layout of `packages/core/`

`packages/core/` has three folders for code. The import text names the folder, so a text shows which file it imports:

| Folder | Import text | Who imports it |
|---|---|---|
| `client/` | `@tinycld/core/client/<path>` | Client code: `app/`, and each file of a package that is not server code |
| `server/` | `@tinycld/core/server/<path>` | Server code: `server/`, `seed.ts` and `migrations/` of a package |
| `shared/` | `@tinycld/core/shared/<path>` | Both. It is the only folder that both sides import |

Each folder has a folder `internal/`. A file there is only for core and for the shell (`app/`, the root `lib/` and `tests/`). A feature never imports it. All other files are public: a feature may import them.

The `exports` map in `packages/core/package.json` gives a feature the public files. A feature may import each of them by name, on its side: see "Imports between packages" in `CONVERSION.md`. For the internal folders the map has only a target for types, so the build refuses them (`package_export_missing`). The target for types is there because the public files of core import internal files by name, and `tsc` reads these too in the project of a feature.

The root `lib/` had one thing, a copy of the emoji modules, and is gone since `2e5c2431`. The rules below hold for it when a lane makes it again.

## The place of a file

1. It imports `react`, `react-native`, `one` or a client file, or its subject is the UI or the state of the client: `client/`.
2. It imports `ferrobase:server` or a server file: `server/`.
3. It is pure and its subject is data (a text, a date, a color, a zod schema): `shared/`.

In `client/` and `shared/`, the folders below have the names of the old code: `components/`, `lib/`, `ui/`. In `server/`, an area has two places:

- `server/internal/<area>/`: its hooks, routes and jobs, and each other file that reaches `ferrobase:server`. `server/index.ts` imports each area. The functions of `rpc.define` are the exception: their entry is `server/rpc.ts`.
- `server/<area>/`: only the functions that a feature calls. They are pure, or they add an entry to a list of core ("Registry registration" in `CONVERSION.md`). They do not reach `ferrobase:server`, also not through another file, so the feature gives them `ctx`, a function or its own objects of `ferrobase:server`. An area with no such function does not have this folder.

**Tests.** A unit test is beside its module, at each place in `client/` and `shared/`: Vitest reads each `*.test.ts` there. A test of more than one module is beside the module that it is about (`client/ui/drawer/escape-in-drawer.test.ts`), or in `client/lib/` when it is about none of them alone (`data-hooks.test.ts`). A test that starts a server is in `server/`. A test needs no line in a list.

**A feature** has its own layout: see "Files of a feature" in `CONVERSION.md`. Its unit tests are in `lib/`, `shared/` and `server/`.

**Pure files that are still in `client/`.** The move left these there, because only client code used them. A lane that needs one in server code moves it to `shared/` in its own PR, with `git mv` and the line in the list: `client/lib/upload-file-types`, `client/lib/user-error`, `client/internal/lib/server-origin`, `client/internal/lib/server-text`, `client/internal/lib/color-themes`, `client/internal/lib/time-limit`, `client/ui/color-picker/palette` and `client/ui/color-picker/normalize-color`. The file then keeps its access: an internal one goes to `shared/internal/lib/`.

These files stay in the root of the package:

- Ferrobase reads `manifest.ts`, `schema.ts`, `seed.ts`, `migrations/`, `help/` and `seed-assets/` there. `schema/` has the parts of `schema.ts`. `ferrobase types` writes files in `server/`, and `ferrobase-slots.ts` in the root. `server/index.ts` is the entry of the server.
- Only Node loads `e2e-helpers.ts`, `playwright-config.ts`, `server-test-helpers.ts`, `vitest-config.ts` and `scripts/`.
- `exports/` has the lists of the public modules.

## Add a file

- **Internal, or below `client/ui/`:** put it there. It needs no line in a list.
- **Public:** put it in `client/`, `server/` or `shared/`, and add its import text to the list of your area, `packages/core/exports/<area>.txt`. Make this file when your area has none. One file for each area keeps the lanes out of one another's changes. When the old text differs in more than the folder of the side, write it after the new one: `rewrite-core-imports.mjs` reads the lists.
- **Public server module:** it does not reach `ferrobase:server`, also not through another file. A feature passes `ctx` or a function in. The types are an exception: `import type { RouteContext } from 'ferrobase:server'` in the file itself is permitted, because no build has it. `import { type RouteContext }` is refused.
- **A package in shared or server code:** `shared/` and the server code of core import only the packages of the list `PACKAGES` in `scripts/core-layout.mjs`, for example `zod`. A lane that needs another pure package adds one line there, with a comment that gives the reason. An Expo module or a package that needs a view, a browser or Node never goes there.
- **An internal name in a public file:** a public file of core may re-export a name of an internal file. The name is then public, and the file stays internal: a lane that changes the name must look for its users in the features. Twenty-four files do it today: `client/lib/use-pkg-access`, `client/lib/use-touch-target`, `client/components/ResponsiveToolbar`, `client/components/sidebar-primitives`, `client/lib/editor/overlay`, `client/lib/editor/rich`, `client/lib/editor/rich/extensions`, `client/lib/editor/warm`, `client/lib/editor/warm/warm-editor-store`, `client/lib/forms/use-form-hosts`, `client/lib/gestures`, `client/lib/shortcuts`, `client/lib/upload-file`, `client/ui/form`, `server/automation/registry`, `server/classifier`, `server/forms`, `server/notify`, `server/notify/registry`, `server/reports/registry`, `server/rpc`, `server/webhooks/registry`, `shared/lib/forms/definition` and `shared/lib/money`.
- **From internal to public:** the lane that owns the file moves it out of `internal/` with `git mv`, corrects the imports, adds the line, and corrects the row in the table below.

When a feature used the file before, remove the line of its old text from `scripts/import-texts-missing/<area>.txt`. That directory has one file for each area, with the names of `exports/`: `org`, `forms`, `reports`, `automation`, `notify`, `search` and `settings` for lanes 1a to 1g, and `base`. `packages` has the texts that no lane of core brings back. The first line of a file names the lane.

## The checks

`pnpm run check` runs `scripts/core-layout.mjs`. It follows the imports through other files, and its error shows each file on the way.

| Rule | Files |
|---|---|
| No import of an internal file of another package | `packages/` |
| No way to server code or `ferrobase:server` | Client code: `app/`, and each package file that is not of the other rows. Also `shared/` and the root `lib/` |
| No way to client code, to `react`, `react-native` or `one`, or to a package with `react` in its name | Server code: `server/`, `seed.ts`, `migrations/`. Also `shared/`, `schema.ts`, `schema/`, `manifest.ts` and the root `lib/` |
| No module of Node, with or without `node:` | `shared/`, `schema.ts`, `schema/`, `manifest.ts` and the root `lib/` |
| Only the packages of the list `PACKAGES`, also through the root `lib/` | `shared/`, `server/`, `seed.ts` and `migrations/` of `packages/core/`. Not `load-env` and the helpers of the server tests, which only Node loads |
| An import of `shared/` in server code has the text `@tinycld/core/shared/…`, not a relative path | `packages/core/` |
| No path through `node_modules/` to a package of the workspace | All |
| A public server module does not reach `ferrobase:server` | `packages/core/server/` |
| A file of core is in one of the three folders or at a path of the root above. A public file is in one list, and each line names a public file | `packages/core/` |
| An old import text has a new text or is missing, not both, and is missing in one list only. A list of missing texts names its lane | `packages/core/exports/`, `scripts/import-texts-missing/` |
| A file with the first line `// copy-of: <npm name>/<path>` is the same as that file, when the package is present ("Rules on the collections of a peer" in `CONVERSION.md`) | `app/`, `lib/`, `packages/`, `tests/` |
| Each new path of the table below names a file | This file |

- **Exceptions:** a unit test, a spec, an e2e helper and a config run in Node and are in no build, so they can import both sides. Only the first rule holds for a test of a feature. The generated `ferrobase-rpc.ts` imports the types of server functions for the client, and the generated `ferrobase-slots.ts` imports the types and the entries of the client slots.
- An `import type` in the file itself counts, except in the rule for public server modules. `import { type X }` is a value import in every rule, also in another file. The types that another file imports do not count, because no build has them.
- `scripts/prove-imports.mjs` builds each text on its side: `client/` in a route, `server/` in the server code of core in a copy of the app, and `shared/` in both. The type check has all of them.
- `scripts/prove-imports.mjs` also refuses an internal text. It builds a route of the shell, where an internal import is permitted, so without this a wrong line in a list would look proven. For the code of the features, the build refuses an internal import, and `core-layout.mjs` also refuses an `import type` and an import of a test, which no build has.
- The check reads each `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs` file.
- Biome refuses the globals of a browser and of Node, and `fetch`, in `packages/core/shared/` (`noRestrictedGlobals` in `biome.json`).
- **Not covered:** server code of a feature that imports a package for the client with no `react` in its name (`uniwind`, `zustand`, `@expo/ui`, `moti`). The list of packages holds only for core, because a feature decides which packages its server code has. G77 covers a part: such a package that imports `react-native` is then refused.
- Ferrobase refuses server code in a client build too (`server_code_imported`), also through another file. It also refuses client code in the server build (`client_code_imported`). No package here names a `client.only` folder yet: see G77.

## Where each file went

The paths are below `packages/core/`. The tests are not in the table: each is beside its module. The table is of the move on 2026-12-22, made by a script outside the repo from the import texts of the feature repos. A file that is newer needs no row.

| Old path | New path | Side | Access | Reason |
|---|---|---|---|---|
| `ui/` | `client/ui/` | client | public | The UI kit. A feature can use each part |
| `ui/form/confirm-text-schema.ts` | `shared/lib/confirm-text-schema.ts` | shared | public | A zod schema. `client/ui/form` also exports it |
| `components/AppErrorBoundary.tsx` | `client/components/AppErrorBoundary.tsx` | client | public | Used or named by: each route file |
| `components/ChangeServerLink.tsx` | `client/internal/components/ChangeServerLink.tsx` | client | internal | Only core and the shell use it |
| `components/ConnectionIndicator.tsx` | `client/internal/components/ConnectionIndicator.tsx` | client | internal | Only core and the shell use it |
| `components/ContextMenu.tsx` | `client/components/ContextMenu.tsx` | client | public | A feature imports it |
| `components/CoreShortcuts.tsx` | `client/internal/components/CoreShortcuts.tsx` | client | internal | Only core and the shell use it |
| `components/DataTableHeader.tsx` | `client/components/DataTableHeader.tsx` | client | public | A feature imports it |
| `components/DocumentTitle.tsx` | `client/components/DocumentTitle.tsx` | client | public | A feature imports it |
| `components/EmptyState.tsx` | `client/components/EmptyState.tsx` | client | public | A feature imports it |
| `components/FAB.tsx` | `client/components/FAB.tsx` | client | public | A feature imports it |
| `components/FrameErrorBoundary.tsx` | `client/internal/components/FrameErrorBoundary.tsx` | client | internal | Only core and the shell use it |
| `components/FrameErrorView.tsx` | `client/internal/components/FrameErrorView.tsx` | client | internal | Only core and the shell use it |
| `components/HoverAction.tsx` | `client/components/HoverAction.tsx` | client | public | A feature imports it |
| `components/Image.native.tsx` | `client/components/Image.native.tsx` | client | public | Used or named by: recipe |
| `components/Image.tsx` | `client/components/Image.tsx` | client | public | Used or named by: recipe |
| `components/Image.web.tsx` | `client/components/Image.web.tsx` | client | public | Used or named by: recipe |
| `components/LoadingState.tsx` | `client/components/LoadingState.tsx` | client | public | A feature imports it |
| `components/MiniCalendar.tsx` | `client/components/MiniCalendar.tsx` | client | public | A feature imports it |
| `components/NavigationThemeProvider.tsx` | `client/internal/components/NavigationThemeProvider.tsx` | client | internal | Only core and the shell use it |
| `components/OverlayErrorNotice.tsx` | `client/internal/components/OverlayErrorNotice.tsx` | client | internal | Only core and the shell use it |
| `components/PageStack.native.tsx` | `client/components/PageStack.native.tsx` | client | public | New on `v1`: it replaces `FrozenStack` and `<Stack>` in the layout of a feature |
| `components/PageStack.tsx` | `client/components/PageStack.tsx` | client | public | New on `v1`: the same |
| `components/PressableLink.tsx` | `client/components/PressableLink.tsx` | client | public | New on `v1`: it replaces `<Link asChild>` around a `Pressable` |
| `components/Providers.tsx` | `client/internal/components/Providers.tsx` | client | internal | Only core and the shell use it |
| `components/ResponsiveToolbar.tsx` | `client/components/ResponsiveToolbar.tsx` | client | public | A feature imports it |
| `components/RootErrorBoundary.tsx` | `client/internal/components/RootErrorBoundary.tsx` | client | internal | Only core and the shell use it |
| `components/RowHoverActions.tsx` | `client/components/RowHoverActions.tsx` | client | public | A feature imports it |
| `components/ScreenHeader.tsx` | `client/components/ScreenHeader.tsx` | client | public | A feature imports it |
| `components/SlotEntries.tsx` | `client/components/SlotEntries.tsx` | client | public | New on `v1`: it draws the entries of a client slot, and replaces `SlotContribution` |
| `components/SortableList.tsx` | `client/components/SortableList.tsx` | client | public | A feature imports it |
| `components/StarIcon.tsx` | `client/components/StarIcon.tsx` | client | public | A feature imports it |
| `components/SuretyGuard.tsx` | `client/components/SuretyGuard.tsx` | client | public | A feature imports it |
| `components/SwipeableRow.tsx` | `client/components/SwipeableRow.tsx` | client | public | A feature imports it |
| `components/ThemeSync.tsx` | `client/internal/components/ThemeSync.tsx` | client | internal | Only core and the shell use it |
| `components/ThemedStatusBar.tsx` | `client/internal/components/ThemedStatusBar.tsx` | client | internal | Only core and the shell use it |
| `components/Toast.tsx` | `client/internal/components/Toast.tsx` | client | internal | Only core and the shell use it |
| `components/ToolbarIconButton.tsx` | `client/components/ToolbarIconButton.tsx` | client | public | A feature imports it |
| `components/ToolbarSeparator.tsx` | `client/internal/components/ToolbarSeparator.tsx` | client | internal | Only core and the shell use it |
| `components/Tooltip.tsx` | `client/components/Tooltip.tsx` | client | public | A feature imports it |
| `components/connect/AddressForm.tsx` | `client/internal/components/connect/AddressForm.tsx` | client | internal | Only core and the shell use it |
| `components/connect/BrandMark.tsx` | `client/internal/components/connect/BrandMark.tsx` | client | internal | Only core and the shell use it |
| `components/connect/ConnectIllustration.tsx` | `client/internal/components/connect/ConnectIllustration.tsx` | client | internal | Only core and the shell use it |
| `components/connect/ConnectScreen.tsx` | `client/internal/components/connect/ConnectScreen.tsx` | client | internal | Only core and the shell use it |
| `components/connect/FormMessage.tsx` | `client/internal/components/connect/FormMessage.tsx` | client | internal | Only core and the shell use it |
| `components/connect/InvalidLinkCard.tsx` | `client/internal/components/connect/InvalidLinkCard.tsx` | client | internal | Only core and the shell use it |
| `components/connect/LateLink.tsx` | `client/internal/components/connect/LateLink.tsx` | client | internal | Only core and the shell use it |
| `components/connect/LoadErrorCard.tsx` | `client/internal/components/connect/LoadErrorCard.tsx` | client | internal | Only core and the shell use it |
| `components/connect/NewPasswordFields.tsx` | `client/internal/components/connect/NewPasswordFields.tsx` | client | internal | Only core and the shell use it |
| `components/connect/OpenServerCard.tsx` | `client/internal/components/connect/OpenServerCard.tsx` | client | internal | Only core and the shell use it |
| `components/connect/PreAuthCard.tsx` | `client/internal/components/connect/PreAuthCard.tsx` | client | internal | Only core and the shell use it |
| `components/connect/PreAuthScreen.tsx` | `client/internal/components/connect/PreAuthScreen.tsx` | client | internal | Only core and the shell use it |
| `components/connect/ReviewModeHints.tsx` | `client/internal/components/connect/ReviewModeHints.tsx` | client | internal | Only core and the shell use it |
| `components/connect/SavedServerList.tsx` | `client/internal/components/connect/SavedServerList.tsx` | client | internal | Only core and the shell use it |
| `components/connect/SubmitButton.tsx` | `client/internal/components/connect/SubmitButton.tsx` | client | internal | Only core and the shell use it |
| `components/connect/TextLink.tsx` | `client/internal/components/connect/TextLink.tsx` | client | internal | Only core and the shell use it |
| `components/connect/TokenLinkPage.tsx` | `client/internal/components/connect/TokenLinkPage.tsx` | client | internal | Only core and the shell use it |
| `components/context-menu-press-guard.ts` | `client/components/context-menu-press-guard.ts` | client | public | A feature imports it |
| `components/focusable-row.ts` | `client/components/focusable-row.ts` | client | public | A feature imports it |
| `components/image-props.ts` | `client/internal/components/image-props.ts` | client | internal | Only core and the shell use it |
| `components/make-icon-from-path.tsx` | `client/components/make-icon-from-path.tsx` | client | public | A feature imports it |
| `components/settings/PackageSettingsScreen.tsx` | `client/internal/components/settings/PackageSettingsScreen.tsx` | client | internal | Only core and the shell use it |
| `components/settings/SettingsGroup.tsx` | `client/internal/components/settings/SettingsGroup.tsx` | client | internal | Only core and the shell use it |
| `components/settings/SettingsIndex.tsx` | `client/internal/components/settings/SettingsIndex.tsx` | client | internal | Only core and the shell use it |
| `components/settings/SettingsPage.tsx` | `client/internal/components/settings/SettingsPage.tsx` | client | internal | Only core and the shell use it |
| `components/settings/ThemeChoice.tsx` | `client/internal/components/settings/ThemeChoice.tsx` | client | internal | Only core and the shell use it |
| `components/settings/security/QrCode.tsx` | `client/components/settings/security/QrCode.tsx` | client | public | A feature imports it |
| `components/settings/security/RecoveryCodesPanel.tsx` | `client/internal/components/settings/security/RecoveryCodesPanel.tsx` | client | internal | Only core and the shell use it |
| `components/settings/security/TotpSetupPanel.tsx` | `client/internal/components/settings/security/TotpSetupPanel.tsx` | client | internal | Only core and the shell use it |
| `components/settings/security/qr-matrix.ts` | `client/components/settings/security/qr-matrix.ts` | client | public | A feature imports it |
| `components/sidebar-primitives/SidebarActionButton.tsx` | `client/internal/components/sidebar-primitives/SidebarActionButton.tsx` | client | internal | Only core and the shell use it |
| `components/sidebar-primitives/SidebarDivider.tsx` | `client/internal/components/sidebar-primitives/SidebarDivider.tsx` | client | internal | Only core and the shell use it |
| `components/sidebar-primitives/SidebarHeading.tsx` | `client/internal/components/sidebar-primitives/SidebarHeading.tsx` | client | internal | Only core and the shell use it |
| `components/sidebar-primitives/SidebarItem.tsx` | `client/components/sidebar-primitives/SidebarItem.tsx` | client | public | A feature imports it |
| `components/sidebar-primitives/SidebarNav.tsx` | `client/internal/components/sidebar-primitives/SidebarNav.tsx` | client | internal | Only core and the shell use it |
| `components/sidebar-primitives/SidebarSlot.tsx` | `client/components/sidebar-primitives/SidebarSlot.tsx` | client | public | A feature imports it |
| `components/sidebar-primitives/index.ts` | `client/components/sidebar-primitives/index.ts` | client | public | A feature imports it |
| `components/toolbar/fit-toolbar-items.ts` | `client/internal/components/toolbar/fit-toolbar-items.ts` | client | internal | Only core and the shell use it |
| `components/workspace/AuthGate.tsx` | `client/internal/components/workspace/AuthGate.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/DrawerRow.tsx` | `client/internal/components/workspace/DrawerRow.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/Landing.tsx` | `client/internal/components/workspace/Landing.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/MobileDrawer.tsx` | `client/internal/components/workspace/MobileDrawer.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/MobileTabBar.tsx` | `client/internal/components/workspace/MobileTabBar.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/MoreDrawer.tsx` | `client/internal/components/workspace/MoreDrawer.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/PackageRail.tsx` | `client/internal/components/workspace/PackageRail.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/PackageSidebar.tsx` | `client/components/workspace/PackageSidebar.tsx` | client | public | New on `v1`: it replaces `sidebar` of the manifest |
| `components/workspace/ServersDrawerSection.tsx` | `client/internal/components/workspace/ServersDrawerSection.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/SignInScreen.tsx` | `client/internal/components/workspace/SignInScreen.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/SkeletonLayout.tsx` | `client/internal/components/workspace/SkeletonLayout.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/UserMenu.tsx` | `client/internal/components/workspace/UserMenu.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/WorkspaceLayout.tsx` | `client/internal/components/workspace/WorkspaceLayout.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/package-icon-map.ts` | `client/internal/components/workspace/package-icon-map.ts` | client | internal | Only core and the shell use it |
| `components/workspace/rail-width.ts` | `client/components/workspace/rail-width.ts` | client | public | A feature imports it |
| `components/workspace/sign-in/EnrollStep.tsx` | `client/internal/components/workspace/sign-in/EnrollStep.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/sign-in/MfaStep.tsx` | `client/internal/components/workspace/sign-in/MfaStep.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/sign-in/StartScreens.tsx` | `client/internal/components/workspace/sign-in/StartScreens.tsx` | client | internal | Only core and the shell use it |
| `components/workspace/useBreakpoint.ts` | `client/components/workspace/use-breakpoint.ts` | client | public | A feature imports it |
| `lib/a11y-state.ts` | `client/lib/a11y-state.ts` | client | public | A feature imports it |
| `lib/accept-link-token.native.ts` | `client/internal/lib/accept-link-token.native.ts` | client | internal | Only core and the shell use it |
| `lib/accept-link-token.ts` | `client/internal/lib/accept-link-token.ts` | client | internal | Only core and the shell use it |
| `lib/auth.ts` | `client/lib/auth.ts` | client | public | A feature imports it |
| `lib/build-mode.ts` | `client/internal/lib/build-mode.ts` | client | internal | Only core and the shell use it |
| `lib/client-build.native.ts` | `client/internal/lib/client-build.native.ts` | client | internal | Only core and the shell use it |
| `lib/client-build.ts` | `client/internal/lib/client-build.ts` | client | internal | Only core and the shell use it |
| `lib/close-link.ts` | `client/internal/lib/close-link.ts` | client | internal | Only core and the shell use it |
| `lib/color-themes.ts` | `client/internal/lib/color-themes.ts` | client | internal | Only core and the shell use it |
| `lib/color-utils.ts` | `shared/lib/color-utils.ts` | shared | public | A feature imports it |
| `lib/connection-indicator.ts` | `client/internal/lib/connection-indicator.ts` | client | internal | Only core and the shell use it |
| `lib/connection-monitor.ts` | `client/internal/lib/connection-monitor.ts` | client | internal | Only core and the shell use it |
| `lib/core-config.ts` | `client/lib/core-config.ts` | client | public | A feature imports it |
| `lib/data-context.tsx` | `client/lib/data-context.tsx` | client | public | Used or named by: `CLAUDE.md`: `useServerFetch` |
| `lib/data.ts` | `client/lib/data.ts` | client | public | Used or named by: `CLAUDE.md`: `currentDb` |
| `lib/dates.ts` | `shared/lib/dates.ts` | shared | public | A feature imports it |
| `lib/detail-surface.ts` | `client/lib/detail-surface.ts` | client | public | A feature imports it |
| `lib/drawer-release.ts` | `client/internal/lib/drawer-release.ts` | client | internal | Only core and the shell use it |
| `lib/emoji/canonical-forms.ts` | `shared/lib/emoji/canonical-forms.ts` | shared | public | `normalize` uses it. `scripts/build-emoji-data.ts` writes it |
| `lib/emoji/normalize.ts` | `shared/lib/emoji/normalize.ts` | shared | public | A feature imports it |
| `lib/emoji/parse.ts` | `shared/lib/emoji/parse.ts` | shared | public | A feature imports it |
| `lib/emoji/search.ts` | `client/internal/lib/emoji/search.ts` | client | internal | Only core and the shell use it |
| `lib/emoji/tones.ts` | `shared/lib/emoji/tones.ts` | shared | public | `normalize` and `parse` use it |
| `lib/error-notice.ts` | `client/internal/lib/error-notice.ts` | client | internal | Only core and the shell use it |
| `lib/error-reports.ts` | `client/internal/lib/error-reports.ts` | client | internal | Only core and the shell use it |
| `lib/errors.ts` | `client/lib/errors.ts` | client | public | A feature imports it |
| `lib/failure-text.ts` | `client/internal/lib/failure-text.ts` | client | internal | Only core and the shell use it |
| `lib/format-utils.ts` | `shared/lib/format-utils.ts` | shared | public | A feature imports it |
| `lib/gestures/index.ts` | `client/lib/gestures/index.ts` | client | public | A feature imports it |
| `lib/gestures/types.ts` | `client/internal/lib/gestures/types.ts` | client | internal | Only core and the shell use it |
| `lib/gestures/use-drag-gesture.native.ts` | `client/internal/lib/gestures/use-drag-gesture.native.ts` | client | internal | Only core and the shell use it |
| `lib/gestures/use-drag-gesture.ts` | `client/internal/lib/gestures/use-drag-gesture.ts` | client | internal | Only core and the shell use it |
| `lib/gestures/use-drag-gesture.web.ts` | `client/internal/lib/gestures/use-drag-gesture.web.ts` | client | internal | Only core and the shell use it |
| `lib/haptics.ts` | `client/lib/haptics.ts` | client | public | A feature imports it |
| `lib/has-page-behind.ts` | `client/internal/lib/has-page-behind.ts` | client | internal | Only core and the shell use it |
| `lib/key-value-storage.native.ts` | `client/internal/lib/key-value-storage.native.ts` | client | internal | Only core and the shell use it |
| `lib/key-value-storage.ts` | `client/internal/lib/key-value-storage.ts` | client | internal | Only core and the shell use it |
| `lib/landing-redirect.ts` | `client/lib/landing-redirect.ts` | client | public | A feature imports it |
| `lib/launch-rollback.native.ts` | `client/internal/lib/launch-rollback.native.ts` | client | internal | Only core and the shell use it |
| `lib/launch-rollback.ts` | `client/internal/lib/launch-rollback.ts` | client | internal | Only core and the shell use it |
| `lib/leave-public-page.ts` | `client/internal/lib/leave-public-page.ts` | client | internal | Only core and the shell use it |
| `lib/leave-public-page.web.ts` | `client/internal/lib/leave-public-page.web.ts` | client | internal | Only core and the shell use it |
| `lib/link-token.ts` | `client/internal/lib/link-token.ts` | client | internal | Only core and the shell use it |
| `lib/load-env.ts` | `server/lib/load-env.ts` | server | public | Node only: a script of `contacts` imports it |
| `lib/logger.ts` | `client/lib/logger.ts` | client | public | A feature imports it |
| `lib/lost-page-state.ts` | `client/internal/lib/lost-page-state.ts` | client | internal | Only core and the shell use it |
| `lib/markdown-escape.ts` | `shared/lib/markdown-escape.ts` | shared | public | A feature imports it |
| `lib/move-focus.ts` | `client/lib/move-focus.ts` | client | public | A feature imports it |
| `lib/mutations.ts` | `client/lib/mutations.ts` | client | public | A feature imports it |
| `lib/nav-perf.ts` | `client/lib/nav-perf.ts` | client | public | A feature imports it |
| `lib/network-status.native.ts` | `client/internal/lib/network-status.native.ts` | client | internal | Only core and the shell use it |
| `lib/network-status.ts` | `client/internal/lib/network-status.ts` | client | internal | Only core and the shell use it |
| `lib/open-current-server.ts` | `client/internal/lib/open-current-server.ts` | client | internal | Only core and the shell use it |
| `lib/open-page.ts` | `client/lib/open-page.ts` | client | public | New on `v1`: it replaces `push`, `navigate` and `replace` of `one` |
| `lib/org-routes.ts` | `client/lib/org-routes.ts` | client | public | A feature imports it |
| `lib/other-tabs.native.ts` | `client/internal/lib/other-tabs.native.ts` | client | internal | Only core and the shell use it |
| `lib/other-tabs.ts` | `client/internal/lib/other-tabs.ts` | client | internal | Only core and the shell use it |
| `lib/packages.ts` | `client/lib/packages.ts` | client | public | New on `v1`: it replaces `lib/packages/use-packages` |
| `lib/page-origin.native.ts` | `client/internal/lib/page-origin.native.ts` | client | internal | Only core and the shell use it |
| `lib/page-origin.ts` | `client/internal/lib/page-origin.ts` | client | internal | Only core and the shell use it |
| `lib/progress-fetch.native.ts` | `client/internal/lib/progress-fetch.native.ts` | client | internal | Only core and the shell use it |
| `lib/progress-fetch.ts` | `client/internal/lib/progress-fetch.ts` | client | internal | Only core and the shell use it |
| `lib/public-config.ts` | `client/internal/lib/public-config.ts` | client | internal | Only core and the shell use it. Its schema is in `shared/internal/lib/public-config.ts`, for the server too |
| `lib/query-client.ts` | `client/internal/lib/query-client.ts` | client | internal | Only core and the shell use it |
| `lib/query-errors.ts` | `client/lib/query-errors.ts` | client | public | A feature imports it |
| `lib/reactions/group.ts` | `shared/lib/reactions/group.ts` | shared | public | A feature imports it |
| `lib/reactions/names.ts` | `shared/internal/lib/reactions/names.ts` | shared | internal | Only core and the shell use it |
| `lib/record-labels/label.ts` | `shared/lib/record-labels/label.ts` | shared | public | A feature imports it |
| `lib/render-error.ts` | `client/internal/lib/render-error.ts` | client | internal | Only core and the shell use it |
| `lib/running-build.native.ts` | `client/internal/lib/running-build.native.ts` | client | internal | Only core and the shell use it |
| `lib/running-build.ts` | `client/internal/lib/running-build.ts` | client | internal | Only core and the shell use it |
| `lib/safe-area-resolve.ts` | `client/internal/lib/safe-area-resolve.ts` | client | internal | Only core and the shell use it |
| `lib/second-step.ts` | `client/internal/lib/second-step.ts` | client | internal | Only core and the shell use it |
| `lib/sentry-library.ts` | `client/internal/lib/sentry-library.ts` | client | internal | Only core and the shell use it |
| `lib/sentry-scrub.ts` | `client/internal/lib/sentry-scrub.ts` | client | internal | Only core and the shell use it |
| `lib/sentry.ts` | `client/lib/sentry.ts` | client | public | A feature imports it |
| `lib/server-address.ts` | `client/lib/server-address.ts` | client | public | A feature imports it |
| `lib/server-fetch.ts` | `client/lib/server-fetch.ts` | client | public | A feature imports it |
| `lib/server-handoff.ts` | `client/internal/lib/server-handoff.ts` | client | internal | Only core and the shell use it |
| `lib/server-host.ts` | `client/internal/lib/server-host.ts` | client | internal | Only core and the shell use it |
| `lib/server-origin.ts` | `client/internal/lib/server-origin.ts` | client | internal | Only core and the shell use it |
| `lib/server-reachability.ts` | `client/internal/lib/server-reachability.ts` | client | internal | Only core and the shell use it |
| `lib/server-text.ts` | `client/internal/lib/server-text.ts` | client | internal | Only core and the shell use it |
| `lib/servers.ts` | `client/lib/servers.ts` | client | public | Used or named by: recipe: `setActiveServer` |
| `lib/session.ts` | `client/lib/session.ts` | client | public | Used or named by: `CLAUDE.md`: `currentSession` |
| `lib/setup/use-needs-setup.ts` | `client/internal/lib/setup/use-needs-setup.ts` | client | internal | Only core and the shell use it |
| `lib/short-code.ts` | `shared/lib/short-code.ts` | shared | public | A feature imports it |
| `lib/shortcuts/dispatch.ts` | `client/internal/lib/shortcuts/dispatch.ts` | client | internal | Only core and the shell use it |
| `lib/shortcuts/editor-focus-state.ts` | `client/internal/lib/shortcuts/editor-focus-state.ts` | client | internal | Only core and the shell use it |
| `lib/shortcuts/help-list.ts` | `client/lib/shortcuts/help-list.ts` | client | public | A feature imports it |
| `lib/shortcuts/help.tsx` | `client/internal/lib/shortcuts/help.tsx` | client | internal | Only core and the shell use it |
| `lib/shortcuts/hint.ts` | `client/internal/lib/shortcuts/hint.ts` | client | internal | Only core and the shell use it |
| `lib/shortcuts/index.ts` | `client/lib/shortcuts/index.ts` | client | public | A feature imports it |
| `lib/shortcuts/keys.ts` | `client/lib/shortcuts/keys.ts` | client | public | A feature imports it |
| `lib/shortcuts/matcher.ts` | `client/lib/shortcuts/matcher.ts` | client | public | A feature imports it |
| `lib/shortcuts/modifier-held.ts` | `client/internal/lib/shortcuts/modifier-held.ts` | client | internal | Only core and the shell use it |
| `lib/shortcuts/provider.android.tsx` | `client/internal/lib/shortcuts/provider.android.tsx` | client | internal | Only core and the shell use it |
| `lib/shortcuts/provider.native.tsx` | `client/internal/lib/shortcuts/provider.native.tsx` | client | internal | Only core and the shell use it |
| `lib/shortcuts/provider.web.tsx` | `client/internal/lib/shortcuts/provider.web.tsx` | client | internal | Only core and the shell use it |
| `lib/shortcuts/registry.ts` | `client/lib/shortcuts/registry.ts` | client | public | A feature imports it |
| `lib/shortcuts/scopes.ts` | `client/lib/shortcuts/scopes.ts` | client | public | A feature imports it |
| `lib/shortcuts/types.ts` | `client/lib/shortcuts/types.ts` | client | public | A feature imports it |
| `lib/shortcuts/use-register.ts` | `client/lib/shortcuts/use-register.ts` | client | public | A feature imports it |
| `lib/sign-in-schemas.ts` | `shared/internal/lib/sign-in-schemas.ts` | shared | internal | Only core and the shell use it |
| `lib/store-reset.ts` | `client/lib/store-reset.ts` | client | public | Used or named by: `CLAUDE.md`: each user store |
| `lib/store.ts` | `client/lib/store.ts` | client | public | A feature imports it |
| `lib/stores/connection-state-store.ts` | `client/internal/lib/stores/connection-state-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/connectivity-store.ts` | `client/lib/stores/connectivity-store.ts` | client | public | A feature imports it |
| `lib/stores/enrolment-store.ts` | `client/internal/lib/stores/enrolment-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/orientation-store.ts` | `client/internal/lib/stores/orientation-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/panel-store.ts` | `client/internal/lib/stores/panel-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/sign-in-notice-store.ts` | `client/internal/lib/stores/sign-in-notice-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/theme-store.ts` | `client/internal/lib/stores/theme-store.ts` | client | internal | Only core and the shell use it |
| `lib/stores/toast-store.ts` | `client/lib/stores/toast-store.ts` | client | public | A feature imports it |
| `lib/stores/window-size-store.ts` | `client/lib/stores/window-size-store.ts` | client | public | A feature imports it |
| `lib/stores/workspace-store.ts` | `client/lib/stores/workspace-store.ts` | client | public | A feature imports it |
| `lib/time-limit.ts` | `client/internal/lib/time-limit.ts` | client | internal | Only core and the shell use it |
| `lib/token-mark.ts` | `client/internal/lib/token-mark.ts` | client | internal | Only core and the shell use it |
| `lib/token-storage.native.ts` | `client/internal/lib/token-storage.native.ts` | client | internal | Only core and the shell use it |
| `lib/token-storage.ts` | `client/internal/lib/token-storage.ts` | client | internal | Only core and the shell use it |
| `lib/upload-file-types.ts` | `client/lib/upload-file-types.ts` | client | public | Used or named by: `gtakeout` |
| `lib/upload-file.ts` | `client/lib/upload-file.ts` | client | public | Used or named by: six features |
| `lib/upload-limit.ts` | `client/internal/lib/upload-limit.ts` | client | internal | Only core and the shell use it |
| `lib/upload-source.native.ts` | `client/internal/lib/upload-source.native.ts` | client | internal | Only core and the shell use it |
| `lib/upload-source.ts` | `client/internal/lib/upload-source.ts` | client | internal | Only core and the shell use it |
| `lib/url-from-state.ts` | `client/lib/url-from-state.ts` | client | public | Used or named by: `urlFromState`, before in `lib/use-url` |
| `lib/use-active-package.ts` | `client/internal/lib/use-active-package.ts` | client | internal | Only core and the shell use it |
| `lib/use-app-theme.ts` | `client/lib/use-app-theme.ts` | client | public | A feature imports it |
| `lib/use-auth-form.ts` | `client/internal/lib/use-auth-form.ts` | client | internal | Only core and the shell use it |
| `lib/use-color-theme.ts` | `client/internal/lib/use-color-theme.ts` | client | internal | Only core and the shell use it |
| `lib/use-connection-monitor.ts` | `client/internal/lib/use-connection-monitor.ts` | client | internal | Only core and the shell use it |
| `lib/use-current-role.ts` | `client/lib/use-current-role.ts` | client | public | Used or named by: `mail`, `boards` |
| `lib/use-debounced-value.ts` | `client/lib/use-debounced-value.ts` | client | public | A feature imports it |
| `lib/use-detail-surface.ts` | `client/lib/use-detail-surface.ts` | client | public | A feature imports it |
| `lib/use-files.ts` | `client/lib/use-files.ts` | client | public | Used or named by: recipe |
| `lib/use-has-page-behind.ts` | `client/internal/lib/use-has-page-behind.ts` | client | internal | Only core and the shell use it |
| `lib/use-late-link.ts` | `client/internal/lib/use-late-link.ts` | client | internal | Only core and the shell use it |
| `lib/use-link-server.ts` | `client/internal/lib/use-link-server.ts` | client | internal | Only core and the shell use it |
| `lib/use-my-live-query.ts` | `client/lib/use-my-live-query.ts` | client | public | A feature imports it |
| `lib/use-navigate-back.ts` | `client/lib/use-navigate-back.ts` | client | public | A feature imports it |
| `lib/use-org-info.ts` | `client/lib/use-org-info.ts` | client | public | Used or named by: `mail`, `books` |
| `lib/use-record.ts` | `client/lib/use-record.ts` | client | public | A feature imports it |
| `lib/use-safe-area.ts` | `client/lib/use-safe-area.ts` | client | public | A feature imports it |
| `lib/use-saved-servers.ts` | `client/internal/lib/use-saved-servers.ts` | client | internal | Only core and the shell use it |
| `lib/use-scroll-shadow.ts` | `client/lib/use-scroll-shadow.ts` | client | public | A feature imports it |
| `lib/use-server-address.ts` | `client/internal/lib/use-server-address.ts` | client | internal | Only core and the shell use it |
| `lib/use-theme-preference.ts` | `client/internal/lib/use-theme-preference.ts` | client | internal | Only core and the shell use it |
| `lib/use-url-state-sync.ts` | `client/lib/use-url-state-sync.ts` | client | public | A feature imports it |
| `lib/use-url.ts` | `client/lib/use-url.ts` | client | public | A feature imports it |
| `lib/use-user-preference.ts` | `client/lib/use-user-preference.ts` | client | public | A feature imports it |
| `lib/use-web-styles.ts` | `client/lib/use-web-styles.ts` | client | public | A feature imports it |
| `lib/use-writes-available.ts` | `client/lib/use-writes-available.ts` | client | public | A feature imports it |
| `lib/user-error.ts` | `client/lib/user-error.ts` | client | public | Used or named by: `CONTRIBUTING.md` |
| `lib/util/color.ts` | `shared/lib/util/color.ts` | shared | public | A feature imports it |
| `lib/work-queue.ts` | `shared/internal/lib/work-queue.ts` | shared | internal | Only core and the shell use it |
| `lib/writes-available.ts` | `client/lib/writes-available.ts` | client | public | A feature imports it |
| `lib/zod-config.ts` | `shared/internal/lib/zod-config.ts` | shared | internal | Only core and the shell use it |
| `server/shell/public-config.ts` | `server/internal/shell/public-config.ts` | server | internal | Only core and the shell use it |
| `server/scratch-app.ts` | `server/internal/scratch-app.ts` | server | internal | Only core and the shell use it |
| `server/test-server.ts` | `server/internal/test-server.ts` | server | internal | Only core and the shell use it |
| `server/test-files.ts` | `server/internal/test-files.ts` | server | internal | Only core and the shell use it |
