# Triage of the core Go modules

This document gives one outcome to each directory of `core/server/`.

- **tinycld commit:** `8cdcceb8` (branch `v1`)
- **Ferrobase commit:** `9d72e487` (`origin/main`). Each Ferrobase path and line number is at this commit.
- **Feature repos ("Used by"):** the local checkouts on `main` on 2026-12-21.

**Summary:** 88 modules, 104500 lines. `removed`: 53 modules, 55036 lines. `ts`: 26 modules, 43966 lines. `ferrobase`: 9 modules, 5498 lines.

## Outcomes

- **`removed`:** Ferrobase supplies the function. When it supplies only a part, the row says what is left and where it goes.
- **`ts`:** the module is TinyCld logic. It becomes TS in the `core` package.
- **`ferrobase`:** the module needs a generic addition to Ferrobase. The row names the gap in `FERROBASE-GAPS.md`.

"Built" means that the function is in Ferrobase at this commit. "Planned" means that an approved Ferrobase spec has the function, but it is not built at this commit. 12 `removed` rows are mostly planned: `caldav`, `carddav`, `deliveryevents`, `editcheckpoint`, `maildomains`, `mailhost`, `mailproto`, `outboundstats`, `realtime`, `sendercontainment`, `sendquota`, `yjsdoc`. A lane that needs one of them waits for that Ferrobase part.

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
| `audit` | 476 | mail, drive, calendar, contacts, books | ts | org | Ferrobase has auth events but no audit log of records: `docs/specs/2026-12-14-js-3c-registries-listeners-design.md:100`. The diff, the redaction and the labels are TinyCld logic in `after` hooks |
| `authfactor` | 236 | drive (tests), boards (tests) | removed | - | Built. App passwords: `README.md:91`. Second factor: `README.md:61`. Check for a protocol: `verify_basic`, `README.md:98` |
| `authidentity` | 99 | mail | ferrobase | - | Not in Ferrobase: `docs/specs/2026-12-10-auth-1c-design.md:25` puts a resolver for sign-in names off. Gap G9. For IMAP and SMTP only, `docs/specs/2026-12-17-mail-package-design.md` section 19 maps an address (planned) |
| `automation` | 4035 | mail, drive, calendar, boards, text, calc | ts | automation | The rule engine, the catalog and the actions are TinyCld logic. Schedules use `cron` and `jobs`. Needs G5 |
| `autoupgrade` | 133 | - | ferrobase | - | Ferrobase upgrades a package only on a command: `README.md:1323`. Gap G15. The screen for the choice of the owner stays in `org` |
| `background` | 245 | mail, drive, calendar, boards, books | removed | - | Built. Jobs with retries, and `after` hooks: `README.md:4342` and `README.md:4282` |
| `backup` | 5751 | - | removed | - | Built. Sets, schedule, local and S3 targets, restore: `README.md:3699`. Left: the Proxmox target (`backup/pbs`), see "For the owner"; the screens need G16 |
| `blankfile` | 89 | text, calc | ts | editor | The choice of a skeleton file for each MIME type is TinyCld logic. `files.put` does not work in a `before` hook (`README.md:3252`), so this is an `after` hook or a job. Needs G5 |
| `branding` | 116 | books | ts | org | The name, the logo and the color of the organization are TinyCld data |
| `caldav` | 2500 | calendar | removed | - | Planned (dav-3 and dav-5): `docs/specs/2026-12-17-dav-package-design.md` section 14 and `docs/specs/2026-12-17-dav-package-design.md:784`. At this commit `dav` serves files only: `README.md:1849`. Left: the field map, in `calendar` |
| `carddav` | 898 | contacts | removed | - | Planned (dav-4): `docs/specs/2026-12-17-dav-package-design.md` section 15 and `docs/specs/2026-12-17-dav-package-design.md:785`. At this commit `dav` serves files only: `README.md:1849`. Left: the field map, in `contacts` |
| `changesignal` | 777 | books | removed | - | Built. Each query is live (`README.md:4036` "Sync protocol"), aggregates too (`README.md:2679`), and raw SQL writes feed subscriptions (`README.md:4502`). Left: the refresh of an open report, in `reports` |
| `classifier` | 928 | mail | ts | automation | The taxonomy, the budget and the provider call are app logic. The call uses `fetch` |
| `cmd` | 108 | - | removed | - | Built. `ferrobase types` writes the types of the server code: `README.md:1096` |
| `coreserver` | 16081 | mail, drive, calendar, contacts, books (tests) | removed | - | Built: start and static files (`README.md:673`), package operations (`README.md:1175`), backups (`README.md:3699`), app updates (`README.md:837`), invites and first setup (`README.md:63`), last owner (`README.md:1814`). Left for TS in `org`: account delete, offboard route, organization name and usage, setup wizard state, boot notices, CLI downloads, demo start (12 files, about 960 lines). Screens for operators need G16 |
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
| `groups` | 579 | mail, drive, boards, books (tests) | removed | - | Built. `user_groups` and `group_members`, and `exists` in a rule: `README.md:2337` and `README.md:2355`. So rows for each member are not necessary. Left: the `group` field and the rules, in each package |
| `guestauth` | 282 | drive, boards | ferrobase | - | `codes.issue` and `codes.redeem` are built (`client/README.md:207`), but server code cannot make a user with an email (`docs/specs/2026-12-10-auth-1c-design.md:159`) and cannot start a session. Gap G10. Left: the grant, in each package |
| `html` | 563 | boards, books | ts | editor | The map of ProseMirror to HTML is app code: `docs/specs/2026-12-17-sync-2d-design.md` section 18.4. It is the schema of the TinyCld editor |
| `htmldiff` | 452 | text | ts | editor | The marks of the compare view of versions are TinyCld logic. `text` is the only user. Measure the speed (spec section 9) |
| `installjob` | 293 | - | removed | - | Built. One operation at a time (`operation_running`) and a record of each one: `README.md:1224` |
| `listeners` | 454 | mail | removed | - | Built. `listeners.bind` and `ferrobase-listen`: `README.md:1654` and `README.md:3984` |
| `logging` | 709 | mail, drive, calendar, boards, books, text | removed | - | Built. Log to stderr, a log database and Sentry: `README.md:3620` and `README.md:3670` |
| `maildomains` | 699 | mail | removed | - | Planned (mail-4 and mail-5). Domains, records, checks, and the domain calls of Postmark: `docs/specs/2026-12-17-mail-package-design.md` sections 20 and 16.6 |
| `mailer` | 1268 | mail, drive, books | removed | - | Built. SMTP, templates and a capture mode: `README.md:3271`. Left: attachments, Cc and a sender name, which `mail.send` refuses (`README.md:3389`): gap G14 |
| `mailhost` | 104 | mail | removed | - | Planned (mail-2). The setting `pkg.mail.hostname`: `docs/specs/2026-12-17-mail-package-design.md` section 27 |
| `mailproto` | 1869 | mail | removed | - | The listen layer is built (mail-1a): `docs/specs/2026-12-17-mail-package-design.md` sections 8.1 and 34. SMTP and IMAP are planned (mail-3, mail-6, mail-7): `docs/specs/2026-12-17-mail-package-design.md` sections 12, 17 and 18 |
| `markdown` | 1243 | boards | ts | editor | The map of ProseMirror to Markdown is app code: `docs/specs/2026-12-17-sync-2d-design.md` section 18.4. The text must stay equal byte for byte |
| `maskedviews` | 216 | - | removed | - | Built. A field with a read rule reads as null where it is hidden, also in a filter: `README.md:2735`. Ferrobase has no view collections, so there is no view to refuse |
| `mfa` | 766 | - | removed | - | Built. TOTP, recovery codes, a pending step and `requireMfa`: `README.md:61`. Left: an owner cannot set `requireMfa` from the app (a superuser only, `docs/specs/2026-12-10-auth-1c-design.md:526`): G16 |
| `multiapptest` | 157 | - | removed | - | Built. Tests prove the isolation of orgs: `README.md:4640` |
| `nativeauth` | 274 | - | ferrobase | - | The browser hand-over exists for providers only. It is necessary for passkeys on native. Gap G6 (`docs/specs/2026-12-10-auth-1c-design.md:27`) |
| `notify` | 577 | mail, drive, calendar, boards | ts | notify | The choice of a channel, mute, mentions and the notification rows are TinyCld logic. The send uses `push.send` and `mail.send` |
| `oauth` | 2972 | mail, drive, calendar, contacts, boards, books, text, calc | ferrobase | - | The OAuth-provider role is "Later": `docs/specs/2026-12-10-auth-1c-design.md:28` and `docs/specs/2026-11-30-ferrobase-design.md:170`. Gap G7. Left for TS in `org`: the consent screen, the scope labels and the CLI client |
| `offboard` | 530 | mail, drive, calendar, boards, books, text, calc | ts | org | Ferrobase has no successor for the rows of a user: `docs/specs/2026-12-14-js-3c-registries-listeners-design.md:99`. Needs G5, with an entry that runs in a write transaction |
| `outboundstats` | 131 | mail | removed | - | Planned (mail-4). The send log and the `deliveries` rows hold the counts: `docs/specs/2026-12-17-mail-package-design.md` sections 9.3 and 16.9. See "For the owner" |
| `passkey` | 706 | - | ferrobase | - | Passkeys are "Later": `docs/specs/2026-12-10-auth-1c-design.md:27` and `docs/specs/2026-11-30-ferrobase-design.md:170`. Gap G6 |
| `payloadgen` | 498 | - | removed | - | Built. `ferrobase types` writes typed calls from `server/rpc.ts`: `README.md:1106` |
| `pb_migrations` | 0 | - | ts | org | JS migrations, no Go. The tables are TinyCld tables. Each area gets its collections in `schema.ts`; most rows (users, roles, invites, audit) are in `org`. Ferrobase writes the SQL migrations: `README.md:1022` |
| `pdfrender` | 172 | books | removed | - | Built. `convert.file` from `html` to `pdf`: `README.md:3545`. Left: the file name header, one line in a route. Not verified: that `@page` rules give the same pages |
| `pkgaccess` | 166 | mail, calendar, books (tests) | ts | org | The levels `full`, `readonly` and `none` for a user and a package are a TinyCld rule. Ferrobase has only grants of a package (`README.md:1287`). Each package adds an `exists` rule on the core collection |
| `pkgbuild` | 4336 | - | removed | - | Built. The binary builds web, native and server code (`README.md:400`) and installs packages (`README.md:1187`). A screen needs G16 |
| `pkgterms` | 193 | - | ts | org | The terms of a package and the decision of the owner are TinyCld logic |
| `previewqueue` | 67 | drive, text, calc | removed | - | Built. A job carries the data to the later step: `README.md:4342`. Module state is empty at each call on a shared thread, so a queue in memory does not work: `README.md:4517` |
| `procgroup` | 219 | - | removed | - | Built. No server child processes: an operation swaps the code in the process (`README.md:1233`). The converter has its own worker control: `README.md:3601` |
| `push` | 163 | - | ferrobase | - | The module sends Web Push to browsers. Ferrobase sends to APNs and FCM only: `README.md:3407`. Gap G8 |
| `quota` | 859 | mail, drive, books | ts | org | Ferrobase has no quota: `docs/specs/2026-12-14-js-3c-registries-listeners-design.md:98`. Needs G5, with an entry that runs in a write transaction |
| `ratelimit` | 167 | drive, boards, books | removed | - | Built. A limit for each address on routes: `client/README.md:195`. Left: a limit for each key (a link, an email) is a counter in `kv`: `client/README.md:244` |
| `readonly` | 522 | mail, drive, calendar, boards, books | removed | - | Built. In an operation the writer holds the client writes: `README.md:1240`. For an org of a shard: `README.md:4715` |
| `realtime` | 4547 | drive, boards, text, calc | removed | - | Planned (2d-3). Rooms, awareness, access, checkpoints and share visitors: `docs/specs/2026-12-17-sync-2d-design.md` sections 11, 12 and 14. Not built at this commit (`docs/specs/2026-12-17-sync-2d-design.md` section 22.3) |
| `render` | 692 | books, text, calc | ferrobase | - | Server code has no HTML sanitizer. The Rust `mail` package plans `ammonia` for its own use (`docs/specs/2026-12-17-mail-package-design.md` section 10.5). Gap G12. Left: the allow lists, in `text` and `calc` |
| `reports` | 27126 | books | ts | reports | The report engine is TinyCld logic. Heavy work is in SQL. Needs G5 and G13 |
| `rlstest` | 1447 | mail (tests), drive (tests), calendar (tests), contacts (tests), boards (tests), books (tests), text (tests), calc (tests) | removed | - | Built. `startServer` runs the shipped schema and rules, and `signIn` gives a user of each role: `client/README.md:303` |
| `safehttp` | 166 | - | removed | - | Built. `fetch` refuses private addresses: `README.md:4336`. `redirect: "manual"` stops redirects: `crates/ferrobase-js/src/fetch.rs:183` |
| `search` | 659 | mail, drive, calendar, contacts, boards, books | ts | search | One query over all packages, with one score. TinyCld logic. Needs G5 |
| `sendercontainment` | 180 | mail | removed | - | Planned (mail-4). The containment task: `docs/specs/2026-12-17-mail-package-design.md` section 16.9. See "For the owner" |
| `sendquota` | 119 | mail | removed | - | Planned (mail-4). A day limit for the deployment, and hour and day limits for a user: `docs/specs/2026-12-17-mail-package-design.md` section 16.9. Left: an hour limit for the deployment, see "For the owner" |
| `sharelink` | 389 | drive, text, calc | ts | sharing | The link rows and the names of visitors are TinyCld logic. Sessions use `tokens.sign` (`client/README.md:202`), and rooms use `yjs.shareToken` (planned, `docs/specs/2026-12-17-sync-2d-design.md` section 14.5) |
| `sharequota` | 229 | drive, boards | ts | sharing | The download limit of a share link is TinyCld logic. The count is in the route that serves the file |
| `shutdown` | 175 | - | removed | - | Built. `serve` stops in a fixed order: `README.md:4613`. A job that a stop cuts runs again: `README.md:4363` |
| `supervise` | 2612 | - | removed | - | Built: an operation swaps the code with no restart (`README.md:1233`). Planned: a new binary with no refused connection (`docs/specs/2026-11-30-ferrobase-design.md:514`) |
| `syscfg` | 179 | mail | removed | - | Built. Each setting has one key and an order of sources, and secrets are sealed: `README.md:113`. A screen for them needs G16 |
| `textextract` | 110 | mail, drive | removed | - | Built. `convert.text`: `README.md:3546` |
| `thumbnails` | 358 | mail, drive, books, text, calc | removed | - | Built. Thumbnails of images: `README.md:3225`. `convert.file` makes an image of a document or a HEIC file: `README.md:3545`. Left: the job that stores that image, in each package |
| `useraccount` | 51 | drive | removed | - | Built. A route checks before each write that the session is valid and the user is enabled: `client/README.md:198`. `can` and `db.as` apply the rules: `README.md:4207` |
| `usernames` | 45 | drive | ts | org | The way to make a username from an email is a TinyCld choice |
| `versionhooks` | 96 | drive, text | ts | editor | Not about package versions: it gives the render, the compare and the restore of a document version for each MIME type. The state part is in `yjs.restore` (planned, `docs/specs/2026-12-17-sync-2d-design.md` section 15). Needs G5 |
| `webdav` | 2199 | drive | removed | - | Built. The Rust package `dav` with `dav.files`: `README.md:1849`. Left: the field map and the hooks, in `drive` |
| `webforms` | 1193 | - | ts | forms | The public pages of forms, with their checks and limits, are TinyCld logic. Embedded forms need G11 |
| `webhookin` | 335 | boards | ts | lib | The signature check, the replay check and the log of a source are a small helper for a public route. HMAC is in `crypto.subtle` and the replay check uses `kv` |
| `yjsdoc` | 880 | boards | removed | - | Planned (2d-3). `yrs` in the core, `yjs.state` and `yjs.apply`: `docs/specs/2026-12-17-sync-2d-design.md` sections 11 and 15. Left for TS in `editor`: the map of a fragment to ProseMirror, with the npm package `yjs` |

## Limits of Ferrobase that shape the TS rows

1. **A package cannot import the server code of another package** (`README.md:4140`). A feature cannot call a server function of `core`. Shared code goes into an npm module that does not import `ferrobase:server`. The caller gives it `db`, `hooks` and the other functions as arguments.
2. **A JS package cannot declare a registry** (`docs/specs/2026-12-14-packages-4-design.md:593`). Thus the Go registries of core have no direct replacement. This is gap G5, and 9 `ts` rows need it.
3. **A package can address only its own collections, the core collections and those of its peers** (`README.md:4141`). `core` cannot name a feature as a peer. Thus `core` cannot read, hook or join the collections of a feature. `reports`, `quota`, `offboard`, `search` and `automation` do this today. G5 includes this access.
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

## For the owner

1. **`backup`:** TinyCld can write backups to a Proxmox Backup Server. Ferrobase has local and S3 targets only. Is the Proxmox target necessary in v1? If yes, it is one more gap.
2. **`fts`:** TinyCld orders the results of a search by relevance. Ferrobase does not, by design: the rank tells about rows that the user cannot read. Is an order by a field sufficient?
3. **`outboundstats`, `sendercontainment`, `sendquota`, `sharequota`:** these modules also let a process outside the app read counts, stop a sender or set limits. That process is out of scope here. The mail package plans no hour limit for the deployment, and its counts are in a private table. Which interface must that process have?
4. **`maildomains`:** an operator can hold the account token of the mail provider outside the app today. The planned mail package calls the domain API of the provider itself. Is this acceptable? The other side of this question is out of scope here.
