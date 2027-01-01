# Core import map and fan-out gate list

This document shows which areas of the `core` package the feature packages import. It also shows the size of the client conversion.

- **tinycld commit:** `f08e8c46` (branch `v1`)
- **Feature repos (local checkouts, `main`):** mail `e6d0063`, drive `0410f6e`, calendar `92d4692`, contacts `84b73d8`, boards `b1ac4f8`, books `1def4cb2`, text `38ec152`, calc `4c0f5c1`, google-takeout-import `45d638a`

**Summary:** the packages use 169 import paths. The paths go to 16 areas, and all of them are gate areas. Only the live pieces of `editor` and `comments` wait for the server Yjs.

## Areas

The names `ui`, `forms`, `reports`, `org`, `notify`, `automation` and `help` are in the design. The names `search`, `sharing`, `editor` and `lib` come from `core-go-triage.md`. These areas are new in this document:

- `data`: the data layer (collections, queries, mutations). The design gives it to the base lane, not to a named area.
- `shell`: the app frame, sign-in state, navigation, package registry, setup and settings screens. These are not UI kit parts and not organization data.
- `files`: the file viewer, upload, download and print. More than one package uses them.
- `testing`: the test harness. It is not app code.
- `comments`: the design names it. Only its live part waits for Yjs.

Differences from `core-go-triage.md`:

- `editor` there holds document maps and versions. Here it also holds the rich editor, the Yjs rooms (`lib/realtime`) and presence.
- `settings` is in a lane of the design, but no document gives it a directory. Here the settings and setup screens are in `shell`.

A target area is a proposal. The planners can move a path between areas. An import path does not show its area: for example, `lib/forms` goes to `forms`. A few client files move to another path: see "Client files that move" in Plan 1.

**The paths in this document are the old import texts.** On `v1`, `client/`, `server/` or `shared/` comes after `@tinycld/core/` (`core-layout.md`). The table there gives the new path of each file. For the new text of each import of a feature, run `node scripts/rewrite-core-imports.mjs`: see "Imports of core" in `CONVERSION.md`.

## Import map

`Files` is the number of package files that name the path. It is not the number of files that import it: the command also counts comments and strings, so some rows are higher than the number of importers. Test files are included.

| Import path | Packages | Files | Target area |
|---|---|---|---|
| `@tinycld/core/components/Avatar` | mail, drive, calendar, contacts, boards, books | 20 | `org` |
| `@tinycld/core/components/AvatarStack` | boards | 1 | `org` |
| `@tinycld/core/components/classifier` | mail | 2 | `automation` |
| `@tinycld/core/components/context-menu-press-guard` | drive | 1 | `ui` |
| `@tinycld/core/components/ContextMenu` | drive, text | 2 | `ui` |
| `@tinycld/core/components/DataTableHeader` | drive, contacts, boards | 3 | `ui` |
| `@tinycld/core/components/DocumentTitle` | mail, drive, calendar, contacts, boards, books, text, calc | 22 | `shell` |
| `@tinycld/core/components/DropZone` | boards, books | 4 | `files` |
| `@tinycld/core/components/editor` | mail, boards, books | 7 | `editor` |
| `@tinycld/core/components/EmptyState` | drive, contacts, boards, books | 11 | `ui` |
| `@tinycld/core/components/FAB` | mail, calendar, books | 3 | `ui` |
| `@tinycld/core/components/focusable-row` | mail, drive, contacts, books | 6 | `ui` |
| `@tinycld/core/components/forms-builder` | books | 4 | `forms` |
| `@tinycld/core/components/groups` | mail, drive, boards | 3 | `org` |
| `@tinycld/core/components/help` | mail, drive, contacts, boards, books, text, calc, google-takeout-import | 33 | `help` |
| `@tinycld/core/components/HoverAction` | mail, drive, contacts | 3 | `ui` |
| `@tinycld/core/components/LabelBadge` | mail, contacts, boards | 9 | `org` |
| `@tinycld/core/components/LabelManagerDialog` | mail, contacts | 2 | `org` |
| `@tinycld/core/components/LoadingState` | mail, drive, calendar, contacts, boards, books | 53 | `ui` |
| `@tinycld/core/components/make-icon-from-path` | calc | 1 | `ui` |
| `@tinycld/core/components/MiniCalendar` | boards | 3 | `ui` |
| `@tinycld/core/components/OrgLogo` | books | 1 | `org` |
| `@tinycld/core/components/PresenceAvatars` | boards, text | 2 | `editor` |
| `@tinycld/core/components/public-share` | drive | 2 | `sharing` |
| `@tinycld/core/components/ResponsiveToolbar` | mail, drive, boards, text, calc | 15 | `ui` |
| `@tinycld/core/components/RowHoverActions` | mail, contacts | 2 | `ui` |
| `@tinycld/core/components/rules` | mail | 1 | `automation` |
| `@tinycld/core/components/ScreenHeader` | mail, drive, calendar, boards | 5 | `ui` |
| `@tinycld/core/components/settings` | mail, drive | 3 | `shell` |
| `@tinycld/core/components/setup` | mail, books | 7 | `shell` |
| `@tinycld/core/components/share` | drive, boards | 2 | `sharing` |
| `@tinycld/core/components/sidebar-primitives` | mail, drive, calendar, contacts, boards, books | 15 | `shell` |
| `@tinycld/core/components/SortableList` | mail, boards, books | 4 | `ui` |
| `@tinycld/core/components/StarIcon` | mail, drive, contacts | 5 | `ui` |
| `@tinycld/core/components/SuretyGuard` | drive, calendar, contacts | 4 | `ui` |
| `@tinycld/core/components/SwipeableRow` | mail, drive, contacts | 5 | `ui` |
| `@tinycld/core/components/ToolbarIconButton` | mail, drive | 4 | `ui` |
| `@tinycld/core/components/Tooltip` | mail, boards, text | 10 | `ui` |
| `@tinycld/core/components/workspace` | mail, drive, calendar, contacts, boards, books | 108 | `shell` |
| `@tinycld/core/e2e-helpers` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 297 | `testing` |
| `@tinycld/core/file-viewer/fetch-rendered-html` | text, calc | 5 | `files` |
| `@tinycld/core/file-viewer/file-icons` | mail, drive, books | 4 | `files` |
| `@tinycld/core/file-viewer/file-naming` | boards | 3 | `files` |
| `@tinycld/core/file-viewer/file-url` | mail, drive, boards, books, text | 11 | `files` |
| `@tinycld/core/file-viewer/HtmlSurface` | drive, text, calc | 3 | `files` |
| `@tinycld/core/file-viewer/picked-file` | drive, boards, books | 17 | `files` |
| `@tinycld/core/file-viewer/preview-action-registry` | mail, drive, boards, text, calc | 8 | `files` |
| `@tinycld/core/file-viewer/PreviewModal` | mail, drive, boards, books | 4 | `files` |
| `@tinycld/core/file-viewer/previews` | books | 1 | `files` |
| `@tinycld/core/file-viewer/registry` | drive, text, calc | 5 | `files` |
| `@tinycld/core/file-viewer/Thumbnail` | drive, boards, books | 5 | `files` |
| `@tinycld/core/file-viewer/types` | mail, drive, boards, books, text, calc | 15 | `files` |
| `@tinycld/core/file-viewer/upload-file` | mail, drive, boards, books | 11 | `files` |
| `@tinycld/core/file-viewer/upload-store` | boards | 5 | `files` |
| `@tinycld/core/file-viewer/use-authed-file-url` | mail, drive, boards, books, text | 8 | `files` |
| `@tinycld/core/file-viewer/use-pick-files` | mail, drive, boards, books | 9 | `files` |
| `@tinycld/core/lib/a11y-state` | mail, drive, boards, books, text, calc, google-takeout-import | 40 | `ui` |
| `@tinycld/core/lib/anon-identity` | drive | 1 | `sharing` |
| `@tinycld/core/lib/audit-log-page` | books | 1 | `org` |
| `@tinycld/core/lib/auth` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 161 | `shell` |
| `@tinycld/core/lib/automation` | mail, drive, calendar, contacts, boards, text, calc | 7 | `automation` |
| `@tinycld/core/lib/avatar` | calendar | 1 | `org` |
| `@tinycld/core/lib/change-signal` | books | 1 | `data` |
| `@tinycld/core/lib/classifier` | mail | 3 | `automation` |
| `@tinycld/core/lib/color-utils` | mail, contacts, boards | 5 | `ui` |
| `@tinycld/core/lib/comments` | text, calc | 10 | `comments` |
| `@tinycld/core/lib/contacts` | mail, drive, calendar | 4 | `lib` |
| `@tinycld/core/lib/core-config` | mail | 1 | `shell` |
| `@tinycld/core/lib/dates` | drive, boards | 16 | `lib` |
| `@tinycld/core/lib/detail-surface` | books | 2 | `ui` |
| `@tinycld/core/lib/editor` | mail, drive, boards, books, text, calc | 70 | `editor` |
| `@tinycld/core/lib/embed-origins` | boards | 2 | `sharing` |
| `@tinycld/core/lib/emoji` | boards | 3 | `ui` |
| `@tinycld/core/lib/errors` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 121 | `lib` |
| `@tinycld/core/lib/event-sources` | calendar, boards | 6 | `shell` |
| `@tinycld/core/lib/file-drop` | mail, boards | 3 | `files` |
| `@tinycld/core/lib/format-utils` | mail, drive, boards, books | 17 | `lib` |
| `@tinycld/core/lib/forms` | boards, books | 150 | `forms` |
| `@tinycld/core/lib/gestures` | calendar, boards, calc | 5 | `ui` |
| `@tinycld/core/lib/groups` | mail, drive, boards | 6 | `org` |
| `@tinycld/core/lib/haptics` | boards | 4 | `ui` |
| `@tinycld/core/lib/help` | mail, drive, calendar, contacts, boards, text, calc | 16 | `help` |
| `@tinycld/core/lib/landing-redirect` | boards | 1 | `shell` |
| `@tinycld/core/lib/load-env` | contacts | 1 | `lib` |
| `@tinycld/core/lib/logger` | mail, drive, boards, books, text, google-takeout-import | 184 | `lib` |
| `@tinycld/core/lib/markdown-escape` | boards | 1 | `lib` |
| `@tinycld/core/lib/members` | mail | 1 | `org` |
| `@tinycld/core/lib/move-focus` | books | 1 | `ui` |
| `@tinycld/core/lib/mutations` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 150 | `data` |
| `@tinycld/core/lib/nav-perf` | mail | 1 | `shell` |
| `@tinycld/core/lib/notifications` | calendar | 1 | `notify` |
| `@tinycld/core/lib/notify` | mail, drive, boards, books | 29 | `notify` |
| `@tinycld/core/lib/org-routes` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 80 | `shell` |
| `@tinycld/core/lib/packages` | mail, drive, calendar, boards, books, google-takeout-import | 15 | `shell` |
| `@tinycld/core/lib/pocketbase` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 508 | `data` |
| `@tinycld/core/lib/print` | text, calc | 4 | `files` |
| `@tinycld/core/lib/proxy-image-urls` | mail | 1 | `lib` |
| `@tinycld/core/lib/query-errors` | drive | 1 | `data` |
| `@tinycld/core/lib/reactions` | boards | 1 | `ui` |
| `@tinycld/core/lib/read-collection-cached` | drive | 2 | `data` |
| `@tinycld/core/lib/realtime` | boards, text, calc | 42 | `editor` |
| `@tinycld/core/lib/realtime-enabled` | boards | 1 | `data` |
| `@tinycld/core/lib/record-labels` | mail | 1 | `lib` |
| `@tinycld/core/lib/recover-live-queries` | books | 106 | `data` |
| `@tinycld/core/lib/save-file` | books | 4 | `files` |
| `@tinycld/core/lib/search` | mail, drive, contacts, boards, books | 5 | `search` |
| `@tinycld/core/lib/sentry` | mail | 2 | `lib` |
| `@tinycld/core/lib/server-address` | mail, drive, boards, books | 8 | `data` |
| `@tinycld/core/lib/server-fetch` | mail, drive, boards, books | 13 | `data` |
| `@tinycld/core/lib/server-rows` | mail, calendar, boards, books | 10 | `data` |
| `@tinycld/core/lib/setup` | mail, books | 3 | `shell` |
| `@tinycld/core/lib/share-token` | boards, books | 3 | `sharing` |
| `@tinycld/core/lib/short-code` | boards, books | 2 | `lib` |
| `@tinycld/core/lib/shortcuts` | mail, drive, calendar, contacts, boards, books, calc | 95 | `shell` |
| `@tinycld/core/lib/store` | mail, drive, calendar, contacts, boards, books, text, calc | 64 | `shell` |
| `@tinycld/core/lib/stores` | mail, drive, calendar, boards, books, text, calc, google-takeout-import | 62 | `shell` |
| `@tinycld/core/lib/upload-file` | mail, drive, boards, text, calc, google-takeout-import | 12 | `files` |
| `@tinycld/core/lib/upload-file-types` | google-takeout-import | 1 | `files` |
| `@tinycld/core/lib/use-api-search` | drive, contacts | 2 | `search` |
| `@tinycld/core/lib/use-app-theme` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 280 | `ui` |
| `@tinycld/core/lib/use-avatar-url` | drive, contacts, boards | 7 | `org` |
| `@tinycld/core/lib/use-current-role` | mail, boards | 7 | `org` |
| `@tinycld/core/lib/use-debounced-value` | books | 6 | `lib` |
| `@tinycld/core/lib/use-detail-surface` | books | 1 | `ui` |
| `@tinycld/core/lib/use-mail-host` | mail | 3 | `shell` |
| `@tinycld/core/lib/use-managed-settings` | mail | 1 | `shell` |
| `@tinycld/core/lib/use-mention-candidates` | text, calc | 4 | `comments` |
| `@tinycld/core/lib/use-my-live-query` | mail, drive, contacts, boards, books, text, google-takeout-import | 30 | `data` |
| `@tinycld/core/lib/use-navigate-back` | mail, calendar, contacts | 5 | `shell` |
| `@tinycld/core/lib/use-org-info` | mail, books | 6 | `org` |
| `@tinycld/core/lib/use-record` | mail, drive, boards, books | 8 | `data` |
| `@tinycld/core/lib/use-safe-area` | mail, boards | 4 | `ui` |
| `@tinycld/core/lib/use-scroll-shadow` | mail | 2 | `ui` |
| `@tinycld/core/lib/use-url` | mail, drive, calendar, contacts, boards, books | 29 | `shell` |
| `@tinycld/core/lib/use-url-state-sync` | drive | 1 | `shell` |
| `@tinycld/core/lib/use-user-preference` | mail, drive, books | 4 | `shell` |
| `@tinycld/core/lib/use-web-styles` | calc | 1 | `ui` |
| `@tinycld/core/lib/use-writes-available` | mail, drive, calendar, books | 64 | `data` |
| `@tinycld/core/lib/util` | boards, text, calc | 4 | `lib` |
| `@tinycld/core/lib/writes-available` | mail, books | 3 | `data` |
| `@tinycld/core/playwright-config` | mail, drive, calendar, contacts, boards, books, google-takeout-import | 7 | `testing` |
| `@tinycld/core/reports/components` | books | 1 | `reports` |
| `@tinycld/core/reports/hooks` | books | 3 | `reports` |
| `@tinycld/core/reports/lib` | books | 48 | `reports` |
| `@tinycld/core/reports/screens` | books | 2 | `reports` |
| `@tinycld/core/types/pbSchema` | mail, drive, calendar, contacts, boards, books, text, calc | 23 | `data` |
| `@tinycld/core/types/pbZodSchema` | books | 5 | `data` |
| `@tinycld/core/ui/button` | mail, drive, calendar, contacts, boards, books, calc, google-takeout-import | 162 | `ui` |
| `@tinycld/core/ui/color-picker` | calendar, boards, text, calc | 8 | `ui` |
| `@tinycld/core/ui/comments` | text, calc | 11 | `comments` |
| `@tinycld/core/ui/ConfirmDialog` | drive, boards, books, text, calc | 19 | `ui` |
| `@tinycld/core/ui/dialog` | drive, calendar, boards, books, calc | 72 | `ui` |
| `@tinycld/core/ui/drawer` | mail, drive, books, text, calc | 10 | `ui` |
| `@tinycld/core/ui/form` | mail, drive, calendar, contacts, boards, books, text, calc | 281 | `ui` |
| `@tinycld/core/ui/forms` | boards, books | 48 | `forms` |
| `@tinycld/core/ui/hooks` | mail, contacts | 6 | `org` |
| `@tinycld/core/ui/menu` | mail, drive, calendar, contacts, boards, books, text, calc | 71 | `ui` |
| `@tinycld/core/ui/menubar` | text, calc | 20 | `ui` |
| `@tinycld/core/ui/overlay` | mail, boards, books, text | 32 | `ui` |
| `@tinycld/core/ui/pick-menu` | boards, books | 10 | `ui` |
| `@tinycld/core/ui/PlainInput` | mail, drive, calendar, boards, books, calc | 30 | `ui` |
| `@tinycld/core/ui/popover` | calendar, boards, books, text, calc | 17 | `ui` |
| `@tinycld/core/ui/PromptDialog` | drive, calendar, boards, text, calc | 8 | `ui` |
| `@tinycld/core/ui/reactions` | boards | 4 | `ui` |
| `@tinycld/core/ui/sheet` | text | 3 | `ui` |
| `@tinycld/core/ui/shortcut-button` | books | 27 | `ui` |
| `@tinycld/core/ui/swipe-dismiss` | boards | 1 | `ui` |
| `@tinycld/core/ui/switch` | mail, drive, books, calc, google-takeout-import | 7 | `ui` |
| `@tinycld/core/vitest-config` | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import | 9 | `testing` |

The table does not include these references, which are not TypeScript imports:

- Each package `manifest.ts` has a `peerVersions` entry for `@tinycld/core`.
- Package `tsconfig.json` files refer to `tsconfig.package-base.json` of core.
- Comments in Go and migration files name core paths.

## The areas of the base lane on v1

State after Task 20 of Plan 1 (2026-12-23). An import text is the full path that a file of a feature repo (`origin/main`) imports, so an area has more texts than import paths. "The list of import texts" in `workspace.md` shows how to make the lists.

| Area | Texts | On `v1` | Missing |
|---|---|---|---|
| `ui` | 60 | 60 | 0 |
| `data` | 16 | 8 | 8 |
| `lib` | 13 | 11 | 2 |
| `shell` | 52 | 30 | 22 |
| `testing` | 3 | 3 | 0 |
| `org`, only `components/Avatar`, `components/AvatarStack`, `lib/avatar` and `lib/use-avatar-url` | 4 | 4 | 0 |

`packages/core/exports/base.txt` has 137 texts, each with its new path: 112 of the 116 texts that are on `v1`, `lib/use-users` and `lib/use-file-url` of Task 20 (see "Avatar" and "File field" in `CONVERSION.md`), six files that are new on `v1` (`components/PageStack`, `components/PressableLink`, `components/SlotEntries`, `components/workspace/PackageSidebar`, `lib/open-page` and `lib/packages`), and 17 files that the documents, the form kit or the code of the features need, which the table in `core-layout.md` gives with a reason. The other four, `lib/load-env` and the three of `testing`, are in `scripts/import-texts-testing.txt`, because only Node loads them.

These paths of `packages/core/` are missing. "Package lanes" means that no file comes back: the lane of each package that imports it changes the import.

| Missing path | Area | Lane, and what replaces it |
|---|---|---|
| `lib/pocketbase`, `types/pbSchema`, `types/pbZodSchema` | `data` | Package lanes: the `schema.ts` of the package and `@ferrobase/client/react`. See "Schema" and "pbtsdb query to the Ferrobase adapter" in `CONVERSION.md` |
| `lib/change-signal`, `lib/read-collection-cached`, `lib/realtime-enabled`, `lib/recover-live-queries`, `lib/server-rows` | `data` | Package lanes. The client of Ferrobase does this work |
| `lib/contacts/use-contact-suggestions` | `lib` | Package lanes: the component `ContactSuggestions` of `client/components/ContactSuggestions` takes its place. The package with the address book gives the entry. See "Address lookup and contact suggestions" in `CONVERSION.md` |
| `lib/proxy-image-urls` | `lib` | `mail` |
| `lib/setup/wizard-logic` | `shell` | `books`: the type `WizardSummary` is in `client/lib/setup/types`. See "Setup step" in `CONVERSION.md` |
| `lib/packages/derive-components` | `shell` | `mail`: its setup step uses it. `slot` of `ferrobase:packages` takes its place: see "Client slot" in `CONVERSION.md` |
| The name `SlotContribution` of `components/sidebar-primitives/SidebarSlot`. The path itself is there, so the rewrite of the imports changes it with no message, and `tsc` then finds the name | `shell` | `mail`. Only its setup step uses it, for tabs with the `label` of each entry. The label goes in the default export of the entry, and `SlotEntryBoundary` of `components/SlotEntries` goes around the part: see "What the old slot had" in `CONVERSION.md` |
| `lib/use-mail-host`, `lib/use-managed-settings` | `shell` | `mail`: no replacement in core |
| `lib/event-sources/` (`registry`, `types`, `use-event-source-module`) | `shell` | 1e |
| `lib/stores/comments-drawer-store` | `shell` | 1e: it is there now. See "Comments" in `CONVERSION.md` |
| `lib/packages/server-notification-types` | `shell` | 1e. It goes away |
| `lib/packages/derive-form-hosts` | `shell` | 1b, as `lib/forms/form-hosts` |
| `lib/stores/takeout-import-store` | `shell` | `gtakeout`, which gets the store |
| `lib/stores/auth-store` | `shell` | Package lanes: `useAuth`, or `currentSession()` of `lib/session` |
| `lib/packages/use-packages` | `shell` | Package lanes: `lib/packages` |
| `lib/editor/use-share-visitor-role` | `sharing` | Package lanes. `useShareVisitor` of `client/lib/share-visitor` takes the place of `useShareLinkVisitorRole`. The kinds `loading`, `member` and `guest` stay, and `anon` is now `anonymous`. `unknown` is gone: a person with no own right is a `visitor`, and stays on the link. The package gives the route, with `shareVisitorKind` of `server/sharing/visitor`. The types are in `shared/lib/share-visitor`. See "The signed-in visitor" in `CONVERSION.md` |
| `components/workspace/FrozenStack` | `shell` | Package lanes: `components/PageStack` |
| `components/workspace/PackageProviderWrapper` | `shell` | `drive`, for its page of a shared link |

## Gate areas

A gate area has one package or more. The `lib` and `components` directories are not areas. `Files` has the same meaning as in the import map. For `editor` and `comments`, the gate includes the client side and not the live pieces of the next section.

| Area | Import paths | Files | Packages |
|---|---|---|---|
| `ui` | 50 | 769 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `forms` | 3 | 182 | boards, books |
| `reports` | 4 | 53 | books |
| `org` | 14 | 54 | mail, drive, calendar, contacts, boards, books |
| `notify` | 2 | 30 | mail, drive, calendar, boards, books |
| `automation` | 4 | 11 | mail, drive, calendar, contacts, boards, text, calc |
| `help` | 2 | 47 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `search` | 2 | 7 | mail, drive, contacts, boards, books |
| `sharing` | 5 | 7 | drive, boards, books |
| `lib` | 13 | 321 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `data` | 16 | 615 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `shell` | 22 | 529 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `files` | 22 | 87 | mail, drive, boards, books, text, calc, google-takeout-import |
| `testing` | 3 | 313 | mail, drive, calendar, contacts, boards, books, text, calc, google-takeout-import |
| `editor` | 4 | 115 | mail, drive, boards, books, text, calc |
| `comments` | 3 | 20 | text, calc |

`testing` has only test harness imports. The base lane supplies it.

## Areas that wait for Yjs

No area waits as a whole. **Built since:** the pin has the server side of live documents, and core has the rooms and the presence (`client/lib/realtime/use-document-room`, "Live documents" in `CONVERSION.md`). The lists below say how it was before. The design (section 8, owner decision of 2026-12-21) puts the client side of `editor` in the gate. Only the server side of live documents waits: Yjs sync, `yjsdoc`, `editcheckpoint` and the live part of `comments`. `yjsdoc` and `editcheckpoint` are server modules, so no package imports them from TypeScript.

### Client pieces that need a live connection

The old client, `lib/realtime/client.ts`, `use-realtime-room.ts` and `protocols.ts`, is removed. A package uses `client/lib/realtime/use-document-room`.

| Piece | Why it cannot work without the server |
|---|---|
| `core/components/PresenceAvatars.tsx` | It shows the other users of a room. Without a room there are none. |

`calc`, `text` and `boards` import these pieces. The design already blocks those three packages on Yjs. `mail`, `drive` and `books` do not import them.

### Core files that import `yjs` or `y-protocols`

Test files are not in this table.

| File (in `core/`) | Area | Without a live connection |
|---|---|---|
| `lib/realtime/use-remote-awareness.ts` | `editor` | Gives an empty list. It imports types only. |
| `lib/realtime/use-y-undo-manager.ts` | `editor` | Works on a local document. |
| `components/PresenceAvatars.tsx` | `editor` | Shows no users. |
| `lib/editor/rich/extensions.ts` | `editor` | Works. Collaboration is added only when `collab` is given (line 135). |
| `lib/editor/rich/yjs-webview-host.ts` | `editor` | Not used. `use-rich-editor.native.tsx:130` makes it only when there is a document. |
| `lib/editor/rich/awareness-webview-host.ts` | `editor` | Not used. `use-rich-editor.native.tsx:147` makes it only when there is presence state. |
| `lib/editor/rich/webview/source/Editor.tsx` | `editor` | Works. Line 401 makes no document when `collab` is not given. |
| `lib/forms/host-ui.ts` | `forms` | Works. It imports types only. |

Thus the rich text field and the editor UI work without the server Yjs. This result comes from a read of the source. No build or test showed it.

`core/lib/comments/` and `core/ui/comments/` import no `yjs` module. Threads, the composer, mentions and the drawer use the data layer, so they work without Yjs. The live part of `comments` is where a package puts a comment into a live document (`text`, `calc`). That part waits.

## Editor decision

**Decision (owner, 2026-12-21):** the client side of `editor` is written without the server Yjs, and it is part of the fan-out gate.

These facts make the decision necessary:

1. `core/ui/forms/fields/RichTextField.tsx:1` (area `forms`) imports `components/editor/LazyEditor`.
2. `core/file-viewer/types.ts:1` (area `files`) imports a type from `lib/editor/editor-mount`.
3. `mail`, `drive` and `books` import the editor, and Yjs does not block them. For example, `books` imports `components/editor/RichTextToolbar` and `lib/editor/rich` (`books/tinycld/books/components/documents/send/SendDocumentForm.tsx`).
4. The packages with non-test files that name `editor` paths are: mail (8), drive (1), boards (13), books (1), text (33), calc (31) (number of files in parentheses).
5. `core/lib/shortcuts/provider.native.tsx:4` imports `../editor/editor-focus-state`. Thus the area `shell` depends on `editor`, and 95 package files name `lib/shortcuts`. `editor-focus-state` is only a focus counter. A suggestion: move it to `shell` or `ui`.

## Client conversion size

Each cell is `source + test`. Test files are files in `tests/` or `__tests__/`, and `*.test.*` or `*.spec.*` files.

`core` is `$V1/core`. `app shell` is `$V1/app` and `$V1/lib`, without generated files.

### Files that import a module

| Part | `pbtsdb` | `expo-router` | `pocketbase` | `@tanstack/react-db` |
|---|---|---|---|---|
| core | 38 + 12 | 55 + 6 | 16 + 16 | 53 + 4 |
| app shell | 1 + 0 | 34 + 0 | 0 + 0 | 3 + 0 |
| mail | 15 + 2 | 10 + 0 | 2 + 6 | 16 + 1 |
| drive | 8 + 1 | 12 + 1 | 1 + 0 | 7 + 0 |
| calendar | 5 + 1 | 9 + 0 | 1 + 0 | 7 + 0 |
| contacts | 2 + 2 | 6 + 0 | 1 + 1 | 2 + 1 |
| boards | 24 + 2 | 20 + 4 | 1 + 0 | 10 + 0 |
| books | 104 + 6 | 183 + 19 | 3 + 19 | 149 + 2 |
| text | 4 + 1 | 8 + 1 | 1 + 0 | 5 + 0 |
| calc | 1 + 1 | 7 + 0 | 1 + 0 | 3 + 0 |
| google-takeout-import | 2 + 0 | 0 + 0 | 1 + 7 | 0 + 0 |
| total | 204 + 28 | 344 + 31 | 28 + 49 | 255 + 8 |

### Calls

| Part | `useLiveQuery` | `useMyLiveQuery` | `useMutation` | `useStore(` | `materialize(` |
|---|---|---|---|---|---|
| core | 74 + 2 | 17 + 5 | 117 + 8 | 86 + 0 | 3 + 0 |
| app shell | 3 + 0 | 0 + 0 | 4 + 0 | 3 + 0 | 0 + 0 |
| mail | 35 + 1 | 15 + 0 | 40 + 0 | 56 + 1 | 23 + 0 |
| drive | 16 + 0 | 4 + 0 | 25 + 0 | 24 + 0 | 1 + 0 |
| calendar | 10 + 0 | 0 + 0 | 14 + 0 | 16 + 0 | 0 + 0 |
| contacts | 2 + 2 | 4 + 0 | 7 + 0 | 7 + 0 | 0 + 0 |
| boards | 11 + 0 | 5 + 0 | 60 + 0 | 62 + 1 | 27 + 0 |
| books | 259 + 7 | 5 + 0 | 88 + 0 | 316 + 3 | 212 + 8 |
| text | 5 + 0 | 1 + 0 | 2 + 0 | 8 + 0 | 0 + 0 |
| calc | 3 + 0 | 0 + 0 | 1 + 0 | 4 + 0 | 0 + 0 |
| google-takeout-import | 0 + 0 | 1 + 0 | 1 + 0 | 0 + 0 | 0 + 0 |
| total | 418 + 12 | 52 + 5 | 359 + 8 | 582 + 5 | 266 + 8 |

Limits of these numbers:

- Most package code gets PocketBase through `@tinycld/core/lib/pocketbase` (508 package files). The `pocketbase` column counts direct imports only.
- `useStore(` does not include files that import `useStore` from `zustand`.
- A call through an alias (for example `useReactQueryMutation`) is not counted.
- The counts are text matches. Lines that start as a comment are removed.

## How the numbers were made

The area of each path was set by hand from the core source. The import map holds that choice. The numbers of the import map and of the area tables come from this script (`bash`). Run it in the directory that holds the feature repos, with `DOC` set to the path of this document. `P` lines are the import map (path, files). `A` lines are the area tables (area, import paths, files).

```bash
DOC=${DOC:?the path of this document}
rg -o "@tinycld/core/[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)?" --glob '*.ts' --glob '*.tsx' mail drive calendar contacts boards books text calc google-takeout-import \
    | sort -u \
    | awk -F: -v doc="$DOC" '
        BEGIN {
            while ((getline line < doc) > 0) {
                n = split(line, c, "|")
                if (n == 6 && c[2] ~ /^ `@tinycld\/core\//) {
                    path = c[2]; area = c[5]; gsub(/[ `]/, "", path); gsub(/[ `]/, "", area); map[path] = area
                }
            }
        }
        {
            paths[$2]++
            a = ($2 in map) ? map[$2] : "UNMAPPED"
            if (!((a, $2) in p)) { p[a, $2] = 1; np[a]++ }
            if (!((a, $1) in f)) { f[a, $1] = 1; nf[a]++ }
        }
        END {
            for (x in paths) print "P", x, paths[x]
            for (a in np) print "A", a, np[a], nf[a]
        }' \
    | sort
```

The Yjs importers come from this command, run in `$V1/core`:

```sh
rg -n "from ['\"](yjs|y-protocols)" --glob '*.ts' --glob '*.tsx' --glob '!**/__tests__/**' --glob '!tests/**' .
```

The conversion size comes from this script (`bash`). A line that starts with `F` is a row of the first table, and `C` is a row of the second table.

```sh
PK="mail drive calendar contacts boards books text calc google-takeout-import"
V1=${V1:?the root of a tinycld clone on v1}; T=${T:?the workspace root of the old stack}
G=(--glob '*.ts' --glob '*.tsx' --glob '!node_modules' --glob '!**/lib/generated/**' --glob '!**/testdata/**')
NT=(--glob '!**/tests/**' --glob '!**/__tests__/**' --glob '!*.test.*' --glob '!*.spec.*')
files() { rg -l "(from|import\(|require\(|^import)\s*['\"]$1(/[^'\"]*)?['\"]" "${G[@]}" "${@:2}" | wc -l | tr -d ' '; }
calls() {
    local name=$1; shift
    local skip=()
    [ "$name" = useStore ] && skip=($(rg -l "\buseStore\b[^;]*from 'zustand'" "${G[@]}" "$@"))
    rg -n "\b$name[<(]" "${G[@]}" "$@" \
        | rg -v ':\d+:\s*(//|\*|/\*)' | rg -v "function $name\b" \
        | { if [ ${#skip[@]} -gt 0 ]; then rg -vF -f <(printf '%s:\n' "${skip[@]}"); else cat; fi; } \
        | rg -o "\b$name[<(]" | wc -l | tr -d ' '
}
row() {
    local label=$1; shift
    local out="| $label |" m a s
    for m in pbtsdb expo-router pocketbase @tanstack/react-db; do a=$(files $m "$@"); s=$(files $m "${NT[@]}" "$@"); out+=" $s + $((a-s)) |"; done
    echo "F$out"
    out="| $label |"
    for m in useLiveQuery useMyLiveQuery useMutation useStore materialize; do a=$(calls $m "$@"); s=$(calls $m "${NT[@]}" "$@"); out+=" $s + $((a-s)) |"; done
    echo "C$out"
}
cd "$T"
row core $V1/core
row "app shell" $V1/app $V1/lib
for p in $PK; do row $p $p; done
row total $V1/core $V1/app $V1/lib $PK
```
