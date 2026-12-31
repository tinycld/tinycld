# Triage of the core Go modules

This document gives one outcome to each directory of `core/server/`.

- **tinycld commit:** `8cdcceb8` (branch `v1`)
- **Ferrobase commit of this document:** `9d72e487`, the first pin. Each Ferrobase path and line number is at this commit. The pin of today is in `ferrobase-version.json`.
- **Feature repos ("Used by"):** the local checkouts on `main` on 2026-12-21.

**Summary:** 88 modules, 104500 lines. `removed`: 53 modules, 55036 lines. `ts`: 26 modules, 43966 lines. `ferrobase`: 9 modules, 5498 lines.

## Outcomes

- **`removed`:** Ferrobase supplies the function. When it supplies only a part, the row says what is left and where it goes.
- **`ts`:** the module is TinyCld logic. It becomes TS in the `core` package.
- **`ferrobase`:** the module needs a generic addition to Ferrobase. The row names the gap in `FERROBASE-GAPS.md`.

"Built" means that the function is in Ferrobase at this commit. "Planned" means that an approved Ferrobase spec has the function, but it is not built at this commit. 12 `removed` rows are mostly planned: `caldav`, `carddav`, `deliveryevents`, `editcheckpoint`, `maildomains`, `mailhost`, `mailproto`, `outboundstats`, `realtime`, `sendercontainment`, `sendquota`, `yjsdoc`. A lane that needs one of them waits for that Ferrobase part.

**Built since, for live documents:** the pin of today has the rooms, the awareness, the access checks, `yjs.onAppend`, the versions, `yjs.state` and `yjs.apply` (`realtime`, `editcheckpoint`, `yjsdoc`). "Live documents" in `CONVERSION.md` says how to use them. A visitor of a share link cannot open a document yet (G164).

## Columns

- **Lines:** Go lines, without test files.
- **Used by:** the feature packages whose Go imports the module. "(tests)" means that only test files import it. "-" means that only core uses it, or nothing.
- **Core area:** the directory in `packages/core/`. The areas `ui`, `forms`, `reports`, `org`, `notify` and `automation` are in the design. These areas are new:
  - `search`: the search over all packages is a lane of its own subject in the design.
  - `sharing`: share links and their limits have no other area.
  - `editor`: the maps and the versions of documents that more than one package uses.
  - `lib`: small helpers that belong to no area.

## Modules

| Module | Lines | Used by | Outcome | Core area | Evidence |
|---|---|---|---|---|---|
| `addressbook` | 61 | mail, contacts | ts | lib | A lookup that one package gives and another package asks for. TinyCld logic. Needs G5 |
| `apierr` | 28 | - | removed | - | Built. `reject(code, message, { field })` keeps the reason for the client: `README.md:4164` |
| `approutes` | 23 | mail, drive, calendar, boards | ts | lib | The URL shapes of the TinyCld app shell |
| `appstate` | 92 | mail, drive, calendar, boards, books, calc | removed | - | Built. Each org has its own state, runtimes and locks: `README.md:4638` "Shard mode". Shared state of server code goes in `kv`: `client/README.md:244` |
| `audit` | 476 | mail, drive, calendar, contacts, books | ts | org | Built. `auditCollection` and `auditEvent` of `packages/core/server/audit` have the diff, the redaction and the labels, in a `beforeCommit` hook of the package that owns the collection. No G5 and no G35. The native audit of Ferrobase does not replace it: see "The native audit of records" in `CONVERSION.md` |
| `authfactor` | 236 | drive (tests), boards (tests) | removed | - | Built. App passwords: `README.md:91`. Second factor: `README.md:61`. Check for a protocol: `verify_basic`, `README.md:98` |
| `authidentity` | 99 | mail | ferrobase | - | Not in Ferrobase: `docs/specs/2026-12-10-auth-1c-design.md:25` puts a resolver for sign-in names off. Gap G9. For IMAP and SMTP only, `docs/specs/2026-12-17-mail-package-design.md` section 19 maps an address (planned) |
| `automation` | 4035 | mail, drive, calendar, boards, text, calc | ts | automation | The rule engine, the catalog and the actions are TinyCld logic. Schedules use `cron` and `jobs`. Done with `provideAutomation`: a package gives its own `db`, `hooks` and `rpc`, so core needs neither G5 nor G35 for it |
| `autoupgrade` | 133 | - | ferrobase | - | Ferrobase upgrades a package only on a command: `README.md:1323`. Gap G15. The screen for the choice of the owner stays in `org` |
| `background` | 245 | mail, drive, calendar, boards, books | removed | - | Built. Jobs with retries, and `after` hooks: `README.md:4342` and `README.md:4282` |
| `backup` | 5751 | - | removed | - | Built. Sets, schedule, local and S3 targets, restore: `README.md:3699`. Left: the Proxmox target (`backup/pbs`), which is G30; the screens need G16 |
| `blankfile` | 89 | text, calc | ts | editor | The choice of a skeleton file for each MIME type is TinyCld logic. `files.put` does not work in a `before` hook (`README.md:3252`), so this is an `after` hook or a job. Needs G5 |
| `branding` | 116 | books | ts | org | The name, the logo and the color of the organization are TinyCld data |
| `caldav` | 2500 | calendar | removed | - | Planned (dav-3 and dav-5): `docs/specs/2026-12-17-dav-package-design.md` section 14 and `docs/specs/2026-12-17-dav-package-design.md:784`. At this commit `dav` serves files only: `README.md:1849`. Left: the field map, in `calendar` |
| `carddav` | 898 | contacts | removed | - | Planned (dav-4): `docs/specs/2026-12-17-dav-package-design.md` section 15 and `docs/specs/2026-12-17-dav-package-design.md:785`. At this commit `dav` serves files only: `README.md:1849`. Left: the field map, in `contacts` |
| `changesignal` | 777 | books | removed | - | Built. Each query is live (`README.md:4036` "Sync protocol"), aggregates too (`README.md:2679`), and raw SQL writes feed subscriptions (`README.md:4502`). Left: the refresh of an open report, in `reports` |
| `classifier` | 928 | mail | ts | automation | The taxonomy, the budget and the provider call are app logic. The call uses `fetch`. Done with `provideClassification` and `requestClassification` |
| `cmd` | 108 | - | removed | - | Built. `ferrobase types` writes the types of the server code: `README.md:1096` |
| `coreserver` | 16081 | mail, drive, calendar, contacts, books (tests) | removed | - | Built: start and static files (`README.md:673`), package operations (`README.md:1175`), backups (`README.md:3699`), app updates (`README.md:837`), invites and first setup (`README.md:63`), last owner (`README.md:1814`). Left for TS in `org`: 12 files, 961 lines, and parts of `users_guard.go` and `static.go`; see "Files of `coreserver` that become TS". This includes the **demo guard** `IsDemoUser` (called by `mail`, `drive` and core), which Ferrobase does not supply, and the seat display. Needs G10, G17, G18 and G19. Screens for operators need G16 |
| `davauth` | 426 | mail | removed | - | Built. Basic sign-in with app passwords and a throttle: `README.md:98` and `README.md:1870` |
| `davcond` | 55 | - | removed | - | Built for files: `README.md:1936`. Planned for calendar objects and contacts (dav-3, dav-4): `docs/specs/2026-12-17-dav-package-design.md:528` |
| `davhooks` | 120 | - | removed | - | Built for files. The registry `dav.hooks`: `README.md:1911`. Planned for calendars and contacts (dav-3, dav-4) |
| `davprefix` | 118 | - | removed | - | Built. Aliases, with a refusal of a bad or double path (`path_claim_refused`): `README.md:1909` |
| `deliveryevents` | 102 | mail | removed | - | Planned (mail-5). The events route and the `deliveries` rows: `docs/specs/2026-12-17-mail-package-design.md` section 16.6 |
| `demoreset` | 79 | books | removed | - | Built. The demo seed deletes rows first, also on a running server: `README.md:1583` and `README.md:1573`. Left: the delete code of each package, in its `seed.ts` |
| `docfonts` | 33 | books | removed | - | Built. The converter reads the font folders of the system fontconfig: `README.md:3607`. The operator installs fonts there; no TinyCld variable is necessary |
| `drainhooks` | 138 | mail | removed | - | Built. At a stop or a swap, listeners stop and connections close: `README.md:4476` |
| `driveshare` | 315 | drive, text, calc | removed | - | Built. `can` and `authorize` apply the rules of a collection of a peer to a user: `README.md:4207`. So the copy of the rules in Go is not necessary. Left: the list of participants, in `drive` |
| `editcheckpoint` | 56 | drive | removed | - | Planned (2d-3). `yjs.onAppend` and `yjs.createVersion`: `docs/specs/2026-12-17-sync-2d-design.md` section 15 |
| `embedpolicy` | 177 | boards | ferrobase | - | `frame-ancestors` is always `none` and no setting changes it: `docs/specs/2026-12-10-auth-1c-design.md:388` and `docs/specs/2026-12-10-auth-1c-design.md:393`. Gap G11. The choice for each link stays in the package |
| `emoji` | 165 | boards | ts | ui | The vocabulary of TinyCld, made by the same script as the client tables. A `before` hook makes the value normal |
| `forms` | 3418 | boards, books | ts | forms | The form definitions, the logic and the computed values are TinyCld logic. Needs G5 |
| `fts` | 629 | calendar, contacts, boards, books | removed | - | Built. Indexes in the schema, live search with rules: `README.md:2759`. Left: no order by relevance (`README.md:2878`), see "For the owner" |
| `groups` | 579 | mail, drive, boards, books (tests) | removed | - | Built. `user_groups` and `group_members`, and `exists` in a rule: `README.md:2337` and `README.md:2355`. So rows for each member are not necessary. Built in core: the groups screen, the share parts and the function `core.deleteGroup`. Core keeps guests out of groups and removes the memberships of a new guest, but after the change of the role. Left: the `group` field and the rules, in each package, each with `throughGroup` and a test of a guest (`CONVERSION.md`) |
| `guestauth` | 282 | drive, boards | ferrobase | - | `codes.issue` and `codes.redeem` are built (`client/README.md:207`), but server code cannot make a user with an email (`docs/specs/2026-12-10-auth-1c-design.md:159`) and cannot start a session. Gap G10. Left: the grant, in each package |
| `html` | 563 | boards, books | ts | editor | The map of ProseMirror to HTML is app code: `docs/specs/2026-12-17-sync-2d-design.md` section 18.4. It is the schema of the TinyCld editor |
| `htmldiff` | 452 | text | ts | editor | The marks of the compare view of versions are TinyCld logic. `text` is the only user. Measure the speed (spec section 9) |
| `installjob` | 293 | - | removed | - | Built. One operation at a time (`operation_running`) and a record of each one: `README.md:1224` |
| `listeners` | 454 | mail | removed | - | Built. `listeners.bind` and `ferrobase-listen`: `README.md:1654` and `README.md:3984` |
| `logging` | 709 | mail, drive, calendar, boards, books, text | removed | - | Built. Log to stderr, a log database and Sentry: `README.md:3620` and `README.md:3670` |
| `maildomains` | 699 | mail | removed | - | Planned (mail-4 and mail-5). Domains, records, checks, and the domain calls of Postmark: `docs/specs/2026-12-17-mail-package-design.md` sections 20 and 16.6. The operator part (the seam for the domain calls) is G31 |
| `mailer` | 1268 | mail, drive, books | removed | - | Built. SMTP, templates and a capture mode: `README.md:3271`. Left: attachments, Cc and a sender name, which `mail.send` refuses (`README.md:3389`): gap G14 |
| `mailhost` | 104 | mail | removed | - | Planned (mail-2). The setting `pkg.mailproto.hostname`: `docs/specs/2026-12-17-mail-package-design.md` section 27, which still has the name `pkg.mail.hostname` from before the rename (G2) |
| `mailproto` | 1869 | mail | removed | - | The listen layer is built (mail-1a): `docs/specs/2026-12-17-mail-package-design.md` sections 8.1 and 34. SMTP and IMAP are planned (mail-3, mail-6, mail-7): `docs/specs/2026-12-17-mail-package-design.md` sections 12, 17 and 18 |
| `markdown` | 1243 | boards | ts | editor | The map of ProseMirror to Markdown is app code: `docs/specs/2026-12-17-sync-2d-design.md` section 18.4. The text must stay equal byte for byte |
| `maskedviews` | 216 | - | removed | - | Built. A field with a read rule reads as null where it is hidden, also in a filter: `README.md:2735`. Ferrobase has no view collections, so there is no view to refuse |
| `mfa` | 766 | - | removed | - | Built. TOTP, recovery codes, a pending step and `requireMfa`: `README.md:61`. Left: an owner cannot set `requireMfa` from the app (a superuser only, `docs/specs/2026-12-10-auth-1c-design.md:526`): G16 |
| `multiapptest` | 157 | - | removed | - | Built. Tests prove the isolation of orgs: `README.md:4640` |
| `nativeauth` | 274 | - | ferrobase | - | The browser hand-over exists for providers only. It is necessary for passkeys on native. Gap G6 (`docs/specs/2026-12-10-auth-1c-design.md:27`) |
| `notify` | 577 | mail, drive, calendar, boards | ts | notify | The choice of a channel, mute, mentions and the notification rows are TinyCld logic. The send uses `push.send` and `mail.send` |
| `oauth` | 2972 | mail, drive, calendar, contacts, boards, books, text, calc | ferrobase | - | The OAuth-provider role is "Later": `docs/specs/2026-12-10-auth-1c-design.md:28` and `docs/specs/2026-11-30-ferrobase-design.md:170`. Gap G7. Left for TS in `org`: the consent screen, the scope labels and the CLI client |
| `offboard` | 530 | mail, drive, calendar, boards, books, text, calc | ts | org | Built on the offboard of Ferrobase (G78). No G5 and no G35. A package marks a field or has `hooks.offboard` (see "Offboard" in `CONVERSION.md`); the part of core is `packages/core/server/internal/offboard`. The members screen calls `auth.admin.remove`, and a user deletes the own account with `auth.deleteAccount` |
| `outboundstats` | 131 | mail | removed | - | Planned (mail-4). The send log and the `deliveries` rows hold the counts: `docs/specs/2026-12-17-mail-package-design.md` sections 9.3 and 16.9. The operator part is G31 |
| `passkey` | 706 | - | ferrobase | - | Passkeys are "Later": `docs/specs/2026-12-10-auth-1c-design.md:27` and `docs/specs/2026-11-30-ferrobase-design.md:170`. Gap G6 |
| `payloadgen` | 498 | - | removed | - | Built. `ferrobase types` writes typed calls from `server/rpc.ts`: `README.md:1106` |
| `pb_migrations` | 0 | - | ts | org | JS migrations, no Go. The tables are TinyCld tables. Each area gets its collections in `schema.ts`; most rows (users, roles, invites, audit) are in `org`. Ferrobase writes the SQL migrations: `README.md:1022` |
| `pdfrender` | 172 | books | removed | - | Built. `convert.file` from `html` to `pdf`: `README.md:3545`. Left: the file name header, one line in a route. `@page` rules give pages since the pin `661dfb358`: "A PDF of more than one page" in `CONVERSION.md` |
| `pkgaccess` | 166 | mail, calendar, books (tests) | ts | org | Built: `packages/core/server/pkgaccess`. No G5 and no G35. The levels `full`, `readonly` and `none` for a user and a package are a TinyCld rule. Ferrobase has only grants of a package (`README.md:1287`). Each package calls `guardPackageWrites`: see "Package access" in `CONVERSION.md` |
| `pkgbuild` | 4336 | - | removed | - | Built. The binary builds web, native and server code (`README.md:400`) and installs packages (`README.md:1187`). A screen needs G16 |
| `pkgterms` | 193 | - | ts | org | The terms of a package and the decision of the owner are TinyCld logic |
| `previewqueue` | 67 | drive, text, calc | removed | - | Built. A job carries the data to the later step: `README.md:4342`. Module state is empty at each call on a shared thread, so a queue in memory does not work: `README.md:4517` |
| `procgroup` | 219 | - | removed | - | Built. No server child processes: an operation swaps the code in the process (`README.md:1233`). The converter has its own worker control: `README.md:3601` |
| `push` | 163 | - | ferrobase | - | The module sends Web Push to browsers. Ferrobase sends to APNs and FCM only: `README.md:3407`. Gap G8 |
| `quota` | 859 | mail, drive, books | ts | org | Ferrobase has no quota: `docs/specs/2026-12-14-js-3c-registries-listeners-design.md:98`. Needs G5, with an entry that runs in a write transaction, and G35 |
| `ratelimit` | 167 | drive, boards, books | removed | - | Built in part. All routes share one fixed limit, 3,000 requests in 5 minutes for each address: `client/README.md:195`. Left: core's limiter takes a chosen limit for each endpoint. Each such limit, for a key (a link, an email, a user) or for an address, is a counter in `kv`: `client/README.md:244`. A limit for an address also needs the client address in a route, which `RouteContext` does not have (`client/src/server.d.ts:341`): gap G19. The header `X-Forwarded-For` reaches a route unchecked, so a client can write a false address in it |
| `readonly` | 522 | mail, drive, calendar, boards, books | removed | - | Built. In an operation the writer holds the client writes: `README.md:1240`. For an org of a shard: `README.md:4715` |
| `realtime` | 4547 | drive, boards, text, calc | removed | - | Planned (2d-3). Rooms, awareness, access, checkpoints and share visitors: `docs/specs/2026-12-17-sync-2d-design.md` sections 11, 12 and 14. Not built at this commit (`docs/specs/2026-12-17-sync-2d-design.md` section 22.3) |
| `render` | 692 | books, text, calc | ferrobase | - | Server code has no HTML sanitizer. The Rust `mailproto` package plans `ammonia` for its own use (`docs/specs/2026-12-17-mail-package-design.md` section 10.5). Gap G12. Left: the allow lists, in `text` and `calc` |
| `reports` | 27126 | books | ts | reports | The report engine is TinyCld logic. Heavy work is in SQL. Needs G5, G13 and G35 |
| `rlstest` | 1447 | mail (tests), drive (tests), calendar (tests), contacts (tests), boards (tests), books (tests), text (tests), calc (tests) | removed | - | Built. `startServer` runs the shipped schema and rules, and `signIn` gives a user of each role: `client/README.md:303` |
| `safehttp` | 166 | - | removed | - | Built. `fetch` refuses private addresses: `README.md:4336`. `redirect: "manual"` stops redirects: `crates/ferrobase-js/src/fetch.rs:183` |
| `search` | 659 | mail, drive, calendar, contacts, boards, books | ts | search | One query over all packages, with one score. TinyCld logic. Needs G5 and G35 |
| `sendercontainment` | 180 | mail | removed | - | Planned (mail-4). The containment task: `docs/specs/2026-12-17-mail-package-design.md` section 16.9. The operator part is G31 |
| `sendquota` | 119 | mail | removed | - | Planned (mail-4). A day limit for the deployment, and hour and day limits for a user: `docs/specs/2026-12-17-mail-package-design.md` section 16.9. The operator part is G31, with the hour limit for the deployment |
| `sharelink` | 389 | drive, text, calc | ts | sharing | The link rows and the names of visitors are TinyCld logic. Sessions use `tokens.sign` (`client/README.md:202`), and rooms use `yjs.shareToken` (planned, `docs/specs/2026-12-17-sync-2d-design.md` section 14.5) |
| `sharequota` | 229 | drive, boards | ts | sharing | The download limit of a share link is TinyCld logic. The count is in the route that serves the file. The operator part is G31 |
| `shutdown` | 175 | - | removed | - | Built. `serve` stops in a fixed order: `README.md:4613`. A job that a stop cuts runs again: `README.md:4363` |
| `supervise` | 2612 | - | removed | - | Built: an operation swaps the code with no restart (`README.md:1233`). Planned: a new binary with no refused connection (`docs/specs/2026-11-30-ferrobase-design.md:514`) |
| `syscfg` | 179 | mail | removed | - | Built. Each setting has one key and an order of sources, and secrets are sealed: `README.md:113`. A screen for them needs G16 |
| `textextract` | 110 | mail, drive | removed | - | Built. `convert.text`: `README.md:3546` |
| `thumbnails` | 358 | mail, drive, books, text, calc | removed | - | Built. `thumbs` makes thumbnails of JPEG, PNG, GIF and WebP only; a HEIC file gets none: `README.md:3239`. For a document, `convert.file` makes an image: `README.md:3545`. For HEIC, use `convert.file` too: omnidoc has `Heic` as an input-only format (`docs/plans/2026-12-17-omnidoc-odf.md:95`). Not verified: a HEIC conversion through `convert.file` (the README does not name the format, and no test of it was found). Left: the job that stores that image, in each package |
| `useraccount` | 51 | drive | removed | - | Built. A route checks before each write that the session is valid and the user is enabled: `client/README.md:198`. `can` and `db.as` apply the rules: `README.md:4207` |
| `usernames` | 45 | drive | ts | org | The way to make a username from an email is a TinyCld choice |
| `versionhooks` | 96 | drive, text | ts | editor | Not about package versions: it gives the render, the compare and the restore of a document version for each MIME type. The state part is in `yjs.restore` (planned, `docs/specs/2026-12-17-sync-2d-design.md` section 15). Needs G5 |
| `webdav` | 2199 | drive | removed | - | Built. The Rust package `dav` with `dav.files`: `README.md:1849`. Left: the field map and the hooks, in `drive` |
| `webforms` | 1193 | - | ts | forms | The public pages of forms, with their checks and limits, are TinyCld logic. Embedded forms need G11 |
| `webhookin` | 335 | boards | ts | lib | The signature check, the replay check and the log of a source are a small helper for a public route. HMAC is in `crypto.subtle` and the replay check uses `kv` |
| `yjsdoc` | 880 | boards | removed | - | Planned (2d-3). `yrs` in the core, `yjs.state` and `yjs.apply`: `docs/specs/2026-12-17-sync-2d-design.md` sections 11 and 15. Left for TS in `editor`: the map of a fragment to ProseMirror, with the npm package `yjs` |

## Files of `coreserver` that become TS

The module has 93 Go files without tests. All of these files go to the area `org`. `coreserver` counts as one `removed` module in the summary, so its 961 lines of TS work are not in the `ts` line count.

| File | Lines | What becomes TS |
|---|---|---|
| `account_delete.go` | 212 | A user deletes or disables the own account, after the user types the own email. An omitted plan keeps the content. Ferrobase has the enable (R43), but no route for the own account. The disable needs G18 |
| `admin_offboard.go` | 83 | An admin removes another user, with a plan for the content. It refuses the own account |
| `audit.go` | 52 | The list of core collections in the audit log, with labels and redacted fields |
| `cli_downloads.go` | 102 | The list of CLI programs and their download links. The programs can be files of `public/` (`README.md:684`). Lane 1g, after G34 |
| `demo.go` | 28 | `IsDemoUser`, the demo guard (below) |
| `demo_lead.go` | 86 | `POST /api/demo/lead`, a public route. It stores the email, the reason, the source, the user agent and the address of a visitor in `demo_leads`. The address needs G19 |
| `demo_start.go` | 122 | `POST /api/demo/start`, a public route. It finds or makes the one demo user and gives a session with no password. Needs G10 |
| `org_info.go` | 67 | The public name, logo and mail host of the organization, before sign-in |
| `org_name.go` | 60 | An owner or admin changes the name (1 to 255 characters) |
| `seats_endpoint.go` | 36 | `GET /api/seats`: the seats in use and the limit, for each signed-in user. The members screen shows them. The count and the limit come from `quota` |
| `setup_wizard_state.go` | 58 | The progress of the first-run wizard |
| `storage_usage.go` | 55 | The storage of each user and the limit, for an owner or admin. The numbers come from `quota` |

Two more files are TS in part:

- **`users_guard.go` (293 lines).** Ferrobase supplies most of it: no client writes a built-in field of `users`, the field rules of G3 cover the added fields, a disable ends the sessions, and auth events record the changes. These rules are left:
  - A demo user cannot change the own profile. The added fields can have a rule for this. The name cannot: a user changes the own name through route R7 of Ferrobase, and no app rule applies there.
  - Only a manager changes the demo flag, and the audit log records each change. The design puts `is_demo` into `metadata`. If a user can write the own `metadata`, a demo user can remove the flag. Thus the flag needs a field of its own, or `metadata` needs a write rule for managers only.
  - An owner or admin changes the username of another user, and only an owner changes that of an owner. In Ferrobase no operation changes a username (`crates/ferrobase-auth/src/ops.rs:747`): gap G17.
  - The prefix `deleted-` is reserved for removed accounts that keep their row. It is necessary only if offboarding keeps the row.
  - The temporary password that an admin sets goes: links only (G4, not needed).
- **`static.go` (448 lines).** `publicConfigScript` gives the web client the Sentry DSN and the public key for Web Push. The client needs another source for them, such as a public route. The key is part of G8.

**The demo guard.** A demo account must send nothing to the outside. These places check it today:

| Place | Effect for a demo user | In v1 |
|---|---|---|
| `mail/server/endpoints_send.go:265` | The message goes to Sent, but not to the provider | The `mail` package |
| `mail/server/smtp_session.go:390` | The same, for a mail program | The Rust `mailproto` package has a planned send gate that can refuse (`docs/specs/2026-12-17-mail-package-design.md:983`). It cannot store the message and skip the send |
| `drive/server/endpoints_share.go:113` and `:176` | The share or the link is made, with no email | The `drive` package |
| `coreserver/invite.go:217` and `:274`, `coreserver/invite_link.go:133` | No invite email | Ferrobase sends this mail itself, and no app code runs before it. See "For the owner", question 5 |
| `notify/notify.go:150` | No Expo push | `notify` in `core` |

Each lane that calls `mail.send` or `push.send` for a user must keep this check. Put one helper in the npm module of `core` that the packages import.

The other files are `removed`. `boot_notices.go`, `unrestored.go` and the `autoupgrade_*.go` files tell the administrators about a failed or reversed upgrade: that is part of G15. The package, build and migration files are replaced by the package operations. `vapid_admin.go` is part of G8. `invite.go` also writes a notification for the invited user: that row is work for `notify`. `usernames.go` only fills old rows.

## Limits of Ferrobase that shape the TS rows

1. **A package cannot import the server code of another package** (`README.md:4140`). A feature cannot call a server function of `core`. Shared code goes into an npm module that does not import `ferrobase:server`. The caller gives it `db`, `hooks` and the other functions as arguments. This was true at `9d72e487`. Since `2e5c2431`, a feature imports a pure server module of core by its name (G25, G50): see "Imports between packages" in `CONVERSION.md`.
2. **A JS package cannot declare a registry** (`docs/specs/2026-12-14-packages-4-design.md:593`). Thus the Go registries of core have no direct replacement. This is true at `9d72e487`. G5 and G25 change it, and 9 `ts` rows need G5.
3. **A package can address only its own collections, the core collections and those of its peers** (`README.md:4141`). `core` cannot name a feature as a peer. Thus `core` cannot read, hook or join the collections of a feature. `reports`, `quota`, `offboard`, `search` and `automation` do this today. This access is gap G35. The brief of G5 does not cover it. `automation` does not need it: a package gives core its own `db` and `hooks` (G25), and `packages/core/server/automation/package-entry.test.ts` proves it with the package `automationstub`.
4. **Module state is empty at each call on a shared thread** (`README.md:4517`). A cache or a counter in memory does not work there. Use `kv` or a table.

## Changes from the first pass of the design

| Module | First pass | Here | Reason |
|---|---|---|---|
| `passkey`, `nativeauth` | Removed | `ferrobase` | Ferrobase has no passkeys |
| `push` | Removed | `ferrobase` | Ferrobase has no Web Push |
| `authidentity` | Removed | `ferrobase` | Ferrobase has no resolver for sign-in names |
| `guestauth` | Removed (check) | `ferrobase` | Server code cannot make a user with an email |
| `autoupgrade` | Removed | `ferrobase` | Ferrobase has no upgrade on a schedule |
| `pkgaccess` | Removed | `ts` | Ferrobase has no access level for a user and a package |
| `versionhooks` | Removed | `ts` | The module is about document versions, not package versions |
| `oauth` | TS | `ferrobase` | The main part is an OAuth server, which needs the auth core |
| `embedpolicy` | TS | `ferrobase` | No TS code can change `frame-ancestors` |
| `groups` | TS | `removed` | Ferrobase has groups in its core |
| `driveshare`, `useraccount` | TS | `removed` | `can` and `authorize` apply the real rules |
| `demoreset` | TS | `removed` | The seed does this work |
| `readonly` | TS | `removed` | The writer holds the client writes in an operation |
| `maskedviews` | TS | `removed` | Ferrobase has field rules and no views |
| `previewqueue`, `editcheckpoint` | TS | `removed` | Jobs, and `yjs.onAppend` |
| `maildomains`, `deliveryevents`, `outboundstats`, `sendercontainment`, `sendquota` | TS | `removed` | The Rust mail package plans these functions |
| `html`, `htmldiff`, `markdown` | Ferrobase addition | `ts` | The maps follow the schema of the TinyCld editor. Pure JS is expected to be sufficient (not measured) |
| `pdfrender`, `textextract`, `docfonts`, `safehttp`, `yjsdoc` | Ferrobase addition | `removed` | Ferrobase has the function, or plans it (`yjsdoc`) |

These modules were not in the first pass: `approutes`, `appstate`, `background`, `cmd`, `coreserver`, `pb_migrations`.

## For the owner: questions, all answered below

1. **`backup`:** TinyCld can write backups to a Proxmox Backup Server. Ferrobase has local and S3 targets only. Is the Proxmox target necessary in v1? If yes, it is one more gap.
2. **`fts`:** TinyCld orders the results of a search by relevance. Ferrobase does not, by design: the rank tells about rows that the user cannot read. Is an order by a field sufficient?
3. **`outboundstats`, `sendercontainment`, `sendquota`, `sharequota`:** these modules also let a process outside the app read counts, stop a sender or set limits. That process is out of scope here. The mail package plans no hour limit for the deployment, and its counts are in a private table. Which interface must that process have?
4. **`maildomains`:** an operator can hold the account token of the mail provider outside the app today. The planned mail package calls the domain API of the provider itself. Is this acceptable? The other side of this question is out of scope here.
5. **Demo account:** the demo user has the role `owner` today. In Ferrobase an owner is a manager, so a demo visitor could send real invite and reset emails to any address (routes R40, R41 and R45, `docs/specs/2026-12-10-auth-1c-design.md:516`). Can the demo user have a role that does not manage users? If not, Ferrobase needs a way to stop these emails for one user.
6. **Owners and admins:** in Ferrobase a manager changes only users with a lower role, and only a superuser can make an owner (`docs/specs/2026-12-10-auth-1c-design.md:174`). Today an owner can make a second owner, and an admin can change another admin. Is the Ferrobase rule acceptable?

### Answers of the owner (2026-12-21)

- **1, `backup`:** the Proxmox target is necessary. It is gap G30 of `FERROBASE-GAPS.md`.
- **2, `fts`:** an order by a field is sufficient.
- **3, the four limit modules:** Ferrobase gets a generic operator interface for the outside process. It is gap G31 of `FERROBASE-GAPS.md`.
- **4, `maildomains`:** a seam is necessary: the domain calls of the mail provider can go to the outside process, which holds the account token. It is part of gap G31.
- **5, demo account:** the demo user gets a role that does not manage users.
- **6, owners and admins:** the Ferrobase rule is acceptable.
- **Temporary password (gap G4):** links only (invite and reset). The password that an admin sets goes.
- **`users` rows:** the Ferrobase read rule is acceptable (each signed-in user reads each row). Each extra field has an explicit read rule.
