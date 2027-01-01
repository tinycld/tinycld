# v1 documents

Spec: `docs/superpowers/specs/2026-12-21-ferrobase-transition-design.md` in the workspace root of the old stack (the directory that holds the clones of `main`).

Phase 0 documents. Paths are from the root of this repo.

- `FERROBASE-GAPS.md`: the gap list, with the gap rows and their briefs.
- `docs/v1/core-go-triage.md`: the triage of the Go code in core.
- `docs/v1/core-import-map.md`: the import map of core, with the old import texts.
- `docs/v1/core-layout.md`: the folders of `packages/core/`, what a feature may import, how a lane adds a file, and the new path of each old file.
- `docs/v1/forms.md`: the guide for a package that gives its records a form.
- `docs/v1/forms-speed.md`: the times of a save of a large form.
- `docs/v1/native-modules.md`: the native modules.
- `docs/v1/native-trial.md`: the result of each native library on web, iOS and Android.
- `docs/v1/schema-inventory.md`: the schema inventory.
- `docs/v1/schema-inventory.sql`: the SQL for the schema inventory.
- `docs/v1/workspace.md`: the assembly of a v1 workspace.
- `docs/v1/test-harness.md`: the test harness.
- `docs/v1/feature-ci.yml`: the CI workflow that a feature repo copies.
- `docs/v1/automation-speed.md`: the speed of automation: the times of the Go code and of the new code, and the targets.
- `docs/v1/notify-speed.md`: the speed of notifications: the times of the Go code and of the new code.
- `docs/v1/call-memory.md`: the memory of a call: what the server code takes, and why a read of many rows goes in pages.
- `docs/v1/reports-baseline.md`: the results of the Go report engine, their form, and the Go tests with no result.

The conversion guide is `CONVERSION.md`. Its section "Open items" lists work that is decided but not done. The section "Next pin raise" of `FERROBASE-GAPS.md` lists the work for the next version of Ferrobase.

## Lanes of phase 1

The base lane (Plan 1) goes first: `docs/superpowers/plans/2026-12-21-ferrobase-transition-core-base.md`, in the same place as the spec. The lanes 1a to 1g start after its Task 19 and run in parallel.

- Each Go module with the outcome `ts` (`core-go-triage.md`) and each core collection that does not go away (`schema-inventory.md`, "no" and "open") is in exactly one lane.
- **Files of `coreserver`** are the files that become TS. They are not modules, so they are not in the count.
- **Areas** are the target areas of `core-import-map.md`.
- **Gaps** are rows of `FERROBASE-GAPS.md`. A lane starts before its gaps close, and leaves the part that waits to the end. All the lanes needed G1, which is merged. G3 is also merged, at `5307f550`, and the pin has it: a lane that names it does not wait. G11, G13, G19 (`ctx.client`), G25, G62, G78 and G79 are merged too, and the pin `6fcd7676` has them. The specs of 1b, 1c, 1f and 1g that use a stub package have the fixture packages `shortcutstub` and `notestub` of `tests/fixtures/packages/` (see "Stub packages" in `test-harness.md`). A stub with a screen has it at `/<package>` until G33. "Interim in Plan 1" means that the base lane does not wait: it has an interim, and changes it when the gap closes. G2 and G12 wait only for package lanes. No lane waits for G4 and G24 (not needed) and for G29 (a script replaces it).

| Lane | Modules | Collections | Areas | Files of `coreserver` | Gaps |
|---|---|---|---|---|---|
| Base | `approutes`, `emoji`, `pb_migrations` | `settings`, `user_preferences`, `users` | `ui`, `data`, `shell` (the frame, sign-in, navigation), `lib`, `testing`, the upload part of `files`, and from `org` only `components/Avatar`, `components/AvatarStack`, `lib/avatar` and `lib/use-avatar-url` (Plan 1, Task 20) | `static.go` (public config) | G3, G9, G25, G33. Interim in Plan 1: G20, G22, G23, G26, G27, G28 |
| 1a org | `audit`, `offboard`, `pkgaccess`, `usernames` | `audit_logs`, `demo_leads`, `label_assignments`, `labels`, `oauth_clients`, `oauth_grants`, `org_pkg_access`, `passkeys` | `org` (without the logo and the name of the organization, and without the four avatar paths of the base lane) | `account_delete.go`, `admin_offboard.go`, `audit.go`, `demo.go`, `demo_lead.go`, `demo_start.go`, `users_guard.go` | G6, G7, G10, G16, G17, G18, G26, G27 |
| 1b forms | `forms`, `webforms` | `form_publications`, `form_submission_files`, `form_submissions`, `forms` | `forms` | - | G5, G11, G19, G20, G25, G33 |
| 1c reports | `reports` | `report_shares`, `reports` | `reports` | - | G5, G13, G14, G25, G27, G33, G35, G64, G65, G67 |
| 1d automation | `automation`, `classifier`, `webhookin` | `classifications`, `classifier_labels`, `classifier_usage`, `rule_runs`, `rules`, `webhook_deliveries` | `automation` | - | G5, G14, G16, G32, G35, G84 |
| 1e notify and editor | `blankfile`, `html`, `htmldiff`, `markdown`, `notify`, `versionhooks` | `comment_mentions`, `notifications`, `push_subscriptions` | `notify`, `editor`, `comments` | - | G5, G8, G22 |
| 1f search and sharing | `addressbook`, `quota`, `search`, `sharelink`, `sharequota` | - | `search`, `sharing`, `files` (the viewer, download and print) | `seats_endpoint.go`, `storage_usage.go` | G5, G10, G19, G21, G25, G31 (the limit part of `sharequota`), G33, G35 |
| 1g settings and help | `branding`, `pkgterms` | `autoupgrade_state`, `org_branding`, `pkg_terms`, `pkg_terms_decisions` | `help`, `shell` (the settings and setup screens), the logo and the name of the organization, and the commands of core for the command line | `cli_downloads.go`, `org_info.go`, `org_name.go`, `setup_wizard_state.go` | G15, G16, G25, G27, G30, G33, G34 |

**Merged for native and the client,** all in the pin `b2088dee` (device runs: `native-trial.md`):

| Gap | Merged at | What the app does now |
|---|---|---|
| G42: `Stack` and `Tabs` find the safe area | `daba6a7f` | `PageStack` of core uses `<Stack>` on native: the pages of `/a/` have it, and a package puts it in its own layout |
| G43: a gesture callback runs on the UI thread | `6ae6d93b` | New gestures need no `runOnJS(true)` |
| G44: a sign-out during a save gives no unhandled rejection | `579572dd` | `packages/core/client/lib/data.test.ts` has a test for it |
| G45: `auth.fetch` does not send with the token of another user | `5769e7bb` | `packages/core/client/lib/server-fetch.ts` keeps its guard: it also ends a request on the wire, and it gives one code, `other_user` |
| G46: `secureStorage` takes the platform | `9b9b8aae` | `token-storage.native.ts` gives `Platform.OS`, and the patch of `react-native-keychain` is gone |
| G39: async generators on native | `7bbb5c6f` | The native app sends its error reports |
| G47: one build of a package | `056b4ad4` | The alias of `@tanstack/db` is gone |
| G48: a mail link opens the app | `9bc76e8a` | `auth.app` in `package.json`, and `linkInUrl` maps the names of Ferrobase to our pages |
| G52: worklets on the web | `27adc964` | Drag and drop works on the web |
| G53: the answer of a refused upload | `19d354b2` | `uploadFile` reads the limit of the server and refuses a larger file before it sends it |
| G54: server code runs on UTC | `edffd40e` | The day of a seed is the UTC day |
| G55: the setup lock is for each client address | `d3df5485` | Nothing changed |
| G32: client slots, and a collection by its address | in `b2088dee` | `SidebarSlot` of core has six slots. See "Client slot" in `CONVERSION.md` |
| Dates in the seed context | `97a93e8e` | `lib/seed/` is gone. See "Seed dates" in `CONVERSION.md` |
| G41: class fields with only a type | `a5cb0eb8` | `FlatList` and `SectionList` can be used on native |

`confirmMfaEnrol` also gives the recovery codes when the device cannot save the sign-in (`08e87114`). The app shows them, and asks the user to sign in again.

**The next raise of the pin** does the work in "Next pin raise" of `FERROBASE-GAPS.md`.

**Lane 1g** has built the settings screens of its area, the help, the branding, the terms and the setup. Two parts wait for Ferrobase, and both are needed before the switch:

| Part | Waits for |
|---|---|
| Task 21: the commands of core for the command line, the downloads in About, the help of the command line | G34. The pin has only `ferrobase remote`, with no commands of packages |
| Task 23: install, upgrade and remove of packages, "backup now" and restart in the app | Operator routes of Ferrobase (G16) |

A restore stays a command on the server, and the app has no way back to an earlier build (owner decisions).

These functions of the old app have no new form, and **the owner has not decided yet** if they come back:

| Old function | What it needs |
|---|---|
| The description of each app, in the Apps step of the setup and in Installed apps | `ClientPackageEntry` of Ferrobase has no description |
| One order of the apps for all people. Now each person sets only their own | A setting of the organization |
| The owner edits the name, the icon and the description of an app | A collection of core |
| The owner registers a package source by hand, and removes its row | Goes with Task 23 |
| Automatic updates: the time of the next check | Ferrobase does not give it |
| Automatic updates: the notice that they are paused, the list of blocked versions, and "Clear" | Ferrobase skips a set of versions that failed before, but it gives no list of them and no way to clear one |
| A button that copies a backup command. Now **Show the commands** opens the help, which has no such button | A button on the code of `MarkdownRenderer` |

The Email step of the setup named the apps that send mail with the same settings. The `mail` lane decides if that text comes back, because its app is the one that sends.

**Also open for lane 1g:** the hand checks of `MarkdownRenderer` on a device: see "Markdown" in `native-trial.md`.

**Open until G9 merges:** the sign-in form accepts an email only. The PR that raises the pin to the commit with G9 closes this item:

- Change the label of the field `identifier` from "Email" to "Email or username", and its message in `packages/core/shared/internal/lib/sign-in-schemas.ts` (`loginSchema`).
- In `tests/e2e/sign-in.spec.ts`, in the test with the text `G9`, expect the app shell in place of the status 401 and the error text. The check of the 401 goes red when a username works, so nobody can forget it.

**Open until G33 merges:** the pages of a package are at `/<package>`, outside `/a`, and a package has no public route. The PR that raises the pin to the commit with G33 closes this item (also see "Next pin raise" in `FERROBASE-GAPS.md`):

- In the app config, mount the routes of packages at `a/(app)`, and the public routes at `p`.
- Remove `atMount` of `packages/core/client/internal/lib/notify/open-notification.ts`: the pages are then at the address that the server writes.
- Give `tests/fixtures/packages/shortcutstub` one public route, `open`.
- Add two cases to `tests/e2e/deep-link.spec.ts`: `/a/shortcutstub` opens inside the frame (the rail is visible), and `/p/shortcutstub/open` opens with no session and no frame.
- Move the page of `tests/fixtures/packages/sharestub` to a public route, and open it in `tests/e2e/public-share.spec.ts` with nobody signed in.

**Open for lane 1a.** `audit`, `offboard` and `pkgaccess` are built, and need neither G5 nor G35. These parts wait:

| Gap | What waits |
|---|---|
| G6 | Passkeys, and the hand-over to the native app |
| G7 | Connected apps, OAuth clients, and the consent and device pages |
| G16 | "Require two-step verification" for an owner who is not a superuser |
| G17 | The change of a username |
| G18 | A user disables the own account |
| G27 | The spec cases that read a mail |

These parts wait for no gap, and are not built: the start of a demo (G10 is merged), the screens of the demo, and the seed environment `demo`. `demo_leads.ip` is never written, and the limit of the lead route counts for the whole server, not for each network (G19 is merged).

**Known limits, not corrected before the switch.**

| No. | Limit |
|---|---|
| 1 | Android, TalkBack: the cursor can go to a key of the keyboard when the question for a proof opens directly after a choice. Seen 1 time in 10. The cause is not known. |
| 2 | Some touch areas are below 44 pt: the back control (38), the tabs of a form (32), menu rows in landscape (33), and a switch when the next row is nearer than 12 px. |
| 3 | Android in landscape: the send button of a reply is mostly below the keyboard. |
| 4 | Help that opens from the menu or the search does not give the cursor back on native. |
| 5 | A lower layer that changes its options, or comes back from hidden, goes to the top of the Escape order (`layer-stack.ts`). No caller does this today. |
| 6 | A field that is owed the focus while it is locked takes it when it is unlocked, also much later (`use-field-focus.ts`). |
| 7 | The action of a toast can be pressed again until the toast goes. |
| 8 | The wait of `page-moves.ts` ends only when One answers. |
| 9 | An invite that a removed person sent stays valid until a manager withdraws it. The gap is G182. |
| 10 | Native: when a layer closes below one that is still open, the control that opened it does not get the cursor of a screen reader back. |
| 11 | A write of a rule gives no audit entry. The write of an app password does not say so. The `metadata` of `auditEvent` is not cut. |
| 12 | The id of the last user stays on the device after the server ended the session. |
| 13 | Void: the owner sets the time (90 days, 1 year, 3 years, never). |
| 14 | Each update of a user, also a new avatar color, makes each open picker of persons read again. |
| 15 | More than 10,000 access rows of one user stop the removal of that user (`offboard/account.ts`). |
| 16 | A press beside the dialog of a new app password closes it, and the password does not show again. |
| 17 | Above about 9,000 persons each picker fails with "The persons did not load" (G89). |
| 18 | Each open of a member reads the states of all members. |
| 19 | A delete of a large group by the API, and not by the app, fails at the limit of the hooks. |
| 20 | The Linux freeze of `frozen-page.spec.ts` has no known cause. The jobs of the CI keep the token of the checkout, except one. |
| 21 | After the server is back, the app connects at the first of these: the next try of the client (up to 12 s later), or the next health probe that answers, when a probe failed before (at most one time in a minute). On the web also at the `online` event and when the page shows again. On native also when the app comes to the front. So a short outage can still last about 12 s in the app. A test that waits for this moves the clock of the page. |
| 22 | Live documents: two people type at the same place before existing text while one of them is offline. When the connection is back, their words can be mixed: `that ` and `the ` before `and so on.` gave `ththe at and so on.` No letter is lost, and both people see the same text. Cause: `updateYText` of `@tiptap/y-tiptap` 3.0.9 finds an edit by comparing the texts and does not know the caret. In the test with short words, 140 of 1,960 cases were mixed, and none at the end of a text (`node scripts/y-tiptap-mixed-words.mjs`; not tested in a browser). The lane of the text package corrects it. |
| 23 | The server trusts the system clock, and neither Ferrobase nor core guards it (G185). When the clock jumps ahead, each delete by age removes rows that are not old, within about a minute: the audit log at its set time, form submissions past their time, webhook deliveries, classifier results, and the sessions and sign-in events of Ferrobase. With "Never delete", the audit log loses nothing. After a jump, the next run of a scheduled job stays that far in the future, also when the clock is correct again, and after a restart. The operator keeps the clock correct with NTP. |
| 24 | On web, a sign-in takes the place of a refresh or a sign-out of another tab that hangs, after at most 2 s. When that tab is stopped fully and cannot give way, the late answer of its request can set the old session cookie again. Each tab then has the older session of the same user until the next sign-in, and the new session stays on the server to its idle end. A session of another user is caught at the next refresh. This is limit A of the client of Ferrobase. |
| 25 | On web, a stopped request can already be at the server, and the browser can send it after the request of the new sign-in. A sign-out that gave way can then end the new session, and the app shows the sign-in again. A sign-in also stops a sign-out that is in flight. When that request did not reach the server, the older session stays there to its idle end, and only the log says it. These are limits B and C of the client of Ferrobase. |
| 26 | On web, "Sign out everywhere" can end with no confirmation of the server, and the app then says that the other devices can still be signed in. It never says that they are signed out when the server did not confirm it. When another user signs in before the result is there, the first user reads only that the server did not confirm it yet. This can happen when another tab of the same browser signs out at the same moment. A press behind a tab that the browser stops fully waits until that tab runs again. These are limit A, the limit of a third tab and limit D of the client of Ferrobase. |

**Comments, notifications, the text editor and live documents** have these limits also. "Phone" means the native app.

| No. | Limit |
|---|---|
| 22 | Comments at a large size. One user can save at most 50 comment texts in 10 s: after a time with no connection, more texts get an error. With very many mentions, up to 5,000 comments on one record, or a package whose read check looks through many folders, a save or a delete can fail at the limit of the hooks. Behind a proxy that is not in `--trusted-proxy`, all visitors of a share link have one rate limit, so one of them can lock out the others. |
| 23 | Comment text. A reader shows no backslash that the writer meant as text, and the name of a mention loses the spaces at its start and end. A mention in a field that did not send can show a cut name of the caret near the right edge. |
| 24 | Notifications and sign-out on a phone. A switch to a server while the app removes it is not blocked. When the key store of the phone hangs, the app gives no sign for up to 10 s. When the read of a token takes more than 5 s at a sign-out, the token can stay. When a push service gives no answer, the other pushes of the same package wait behind a large group (with 1,000 users about 500 s for each try), and a push that is older than 1 hour is not sent. On a server with one shared thread, two packages in this state can stop the other background jobs for that time. |
| 25 | Text editor, web and phone. A press in the empty area below a short text gives no focus. An image as the last block can lose its selection. A code block or a table that is first in a quote keeps its margin. When the list moves because the keyboard closes, it can go to a comment field with the focus. |
| 26 | Text editor on a phone, seldom: after the menu of the system, the next Bold can change the earlier word, a new color or name can make the editor ignore a move of the caret, and the order of the events can lose a selection. Text typed while the editor moves can be lost, and early letters get no capital letter. With an open edit on Android, the first two Tab keys of a hardware keyboard are lost. |
| 27 | Text editor on a phone, locked text and layout. A long press on a locked text gives the focus back. With a hardware keyboard, a tap on a locked text loses the first letter. A press on a locked text while its page starts again can leave the editor waiting for the focus. In landscape, the keyboard can cover a line of the list of people, a layer opened directly after a tap on a locked text can lose the focus, and many texts that were not sent leave little room for the comments. After Resolve, a screen reader can stay on a hidden filter. A sheet of the system does not tell the page that it lost the focus. No build check proves that the app has one copy of Yjs; with two, a shared text does not sync. |
| 28 | Live documents. On a slow network, "Not saved yet" can stay while a person types (G166). A browser tab in the background can leave the list of people and come back. "Back" at the moment of a page load, before the app starts, is ignored. |

When a user deletes the own account, there is no choice of a person who gets the work, as the old dialog had: `auth.deleteAccount` has no `transferTo`. An owner or an admin who removes the user can choose one.

**Open until G60:** a changed client can lie about the size of a file, so it can pass the storage limit. It can also send a size that is too large, with no file, and fill the organization, so that nobody can add a file. A limit for each user makes this effect smaller. The server counts the size that the client writes in the record. After G60, a `before` hook of `registerStorageSources` sets the size field from the stored file (`fileField` of the source), and a test sends the size 1 for a file of 1,000 bytes. Lane 1f owns it.

Each gap has one owner lane, which adds it to Ferrobase when the lane ports: see "Owners" in `FERROBASE-GAPS.md`. The Gaps column above lists what a lane waits for, not what it owns.

Order inside the lanes:

- **1e does the client side of `editor` first.** The rich text field of 1b and the file viewer of 1f import it.
- **1f does `sharelink` before the share screens.** `drive` and `boards` need both.

Plan decisions. The design names seven lanes, and these parts had no lane:

- **Plan decision:** `editor` and `comments` go to 1e. Reason: 1e is the smallest lane, and the mentions of a comment are already in `notify`.
- **Plan decision:** `sharing` and the rest of `files` go to 1f. Reason: the design puts share links in 1f, and a share page shows a file.
- **Plan decision:** `webhookin` goes to 1d. Reason: an inbound event is a source of automation, and the base lane has no user of it.
- **Plan decision:** `addressbook` goes to 1f. Reason: it is a lookup over packages with the same registry (G5) as `search`.
- **Plan decision:** `passkeys` go to 1a, not to the base lane. Reason: they wait for an open gap (G6), and sign-in works without them. The sign-in with a username or an email (G9) is in the base lane.
- **Plan decision:** `labels` go to 1a. Reason: the import map puts their components in `org`. This lane also moves `ui/hooks` to `client/lib/labels/`.
- **Plan decision:** no lane converts the Go CLI (`cli/`). Reason: its generic half moves to Ferrobase (G34, decided by the owner, 2026-12-21). After G34, a small task of 1g writes the feature commands of core in TypeScript and deletes `cli/`, because 1g has the CLI downloads. Each package lane writes its own commands. The Go CLI does not build on `v1`.
- **Plan decision:** the four avatar paths of `org` go to the base lane. Reason: they read the extra fields of `users` (G3), which the base lane declares (Plan 1, Task 20).

Check of the list (run in the root of this repo; each command prints nothing when the list is complete):

```bash
lane() { awk -F'|' -v c="$1" '/^## Lanes/{on=1} on && /^\| (Base|1[a-g]) /{print $c}' docs/v1/README.md | grep -oE '`[a-z_]+`' | tr -d '`' | sort; }
diff <(lane 3) <(awk -F'|' '/^## Modules/{on=1} /^## Files of/{on=0} on && $5==" ts "{print $2}' docs/v1/core-go-triage.md | tr -d ' `' | sort)
diff <(lane 4) <(awk -F'|' '/^## Core collections by area/{on=1} on && ($5==" no "||$5==" open "){print $3}' docs/v1/schema-inventory.md | tr -d ' `' | sort)
```

## Error reports of the app

The app sends its errors to the Sentry service of the operator, and to no other place. With no DSN it sends nothing, and the browser does not load the library. The operator sets three values:

| Setting | Value |
|---|---|
| `FERROBASE_PKG_CORE_SENTRY_DSN` | The DSN of the project. Each visitor can read it |
| `FERROBASE_PKG_CORE_ENVIRONMENT` | The name of the environment in the reports. The default is `production` |
| `FERROBASE_HTTP_CSP` | `{"connect-src":["https://<host of the DSN>"]}`. Without it, the policy of the page refuses each report |

- The app reads the first two from `GET /api/core/public-config` after the first paint. It keeps at most 100 log records until then.
- The native app sends its reports in the same way. Its native library sends the report of a native crash itself, and `sentry-scrub.ts` does not see that one. So the native library makes no breadcrumb and no session: `packages/core/client/lib/sentry.ts` turns them off. The library has no option for the breadcrumbs of touches on Android, and no test run had one.
- These stay in the native app, with no scrub of ours: the reports of a native crash, of a hang or an end for too much memory (iOS), and of an app that does not answer (Android). Each native report has a random id of the installation. It is not the id of an account.
- A development build sends nothing.
- `packages/core/client/internal/lib/sentry-scrub.ts` removes tokens, cookies, `Authorization` headers, signatures of file addresses, email addresses and private fields before a report goes out.
- By default Ferrobase serves no source maps (`serve --source-maps` does), so the stack of a web report has the names of the build.
- An error of `Providers` (`packages/core/client/internal/components/Providers.tsx`) is outside our boundaries, because their views need its theme. It shows the view of One and gets no report. That view has no button on native, so the user must start the app again.
- The stack on the error screen ends at 10,000 characters. A report has its stack as frames, and nothing cuts it as a whole.
- If a hook of `OverlayErrorNotice` throws, the app goes to the view of One.
- A native update that throws in its first render shows no screen of ours and gets no report from it: the app goes back to the version before.
- The errors of the server go to Sentry through Ferrobase, with settings of its own.

**Check it after each change of these values.** A mistake in `FERROBASE_HTTP_CSP` gives no sign on the server: the browser of the visitor refuses each report, and only its console says so (G73 in `FERROBASE-GAPS.md`).

1. Open the app in a browser.
2. Write this in the console of the page: `setTimeout(() => { throw new Error('report check') })`.
3. Look for "report check" in the error-report service. If it is not there, look for a line about `Content Security Policy` in the console, and correct `connect-src`.

The app does not tell the server about a refused report. No route takes a log line from a page, and one that works before the sign-in would let each visitor write in the log of the server.

## Links of the About screen

An operator who has a privacy policy of their own, or who runs changed code, sets these values. Each visitor can read them in `GET /api/core/public-config`.

| Setting | Value |
|---|---|
| `FERROBASE_PKG_CORE_PRIVACY_URL` | The address of the privacy policy. The default is `https://tinycld.org/privacy` |
| `FERROBASE_PKG_CORE_SOURCE_URL` | The address of the source code. The default is `https://github.com/tinycld/tinycld` |

- Each address must start with `https://`. The server also refuses an address with a user name (`https://name@host`), and a host that is an IPv6 address or has letters that are not ASCII. For such a name, give its ASCII form (`xn--…`).
- A refused value has no effect: the app uses the default, and the log of the server names the setting, and not the value, in one line (`core.public-config`). The line does not come again for the same value, also after a new start.
- The defaults are only in `packages/core/client/internal/lib/use-public-links.ts`.

About also shows the version of each package with the start of its git commit. "Report an issue" shows the same for core and the chosen package. The build reads the commit from the repository by itself. Give the day of the build in the environment of the build command, or the row "Built" is not there: `SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)`. A build with no `.git`, for example in an image, needs `FERROBASE_BUILD_COMMIT` too, which gives the commit of the app but not of a package.

## Links in a mail

The setup line and each mail link go to a page of the server that offers "Open in the app". The operator sets five values, so that the page also offers "Continue in the browser":

| Setting | Value |
|---|---|
| `FERROBASE_AUTH_URLS_SETUP` | `https://<server>/a/setup#token={token}` |
| `FERROBASE_AUTH_URLS_INVITE` | `https://<server>/a/accept-invite#token={token}` |
| `FERROBASE_AUTH_URLS_RESET` | `https://<server>/a/reset-password#token={token}` |
| `FERROBASE_AUTH_URLS_VERIFY` | `https://<server>/a/verify-email#token={token}` |
| `FERROBASE_AUTH_URLS_EMAIL_CHANGE` | `https://<server>/a/confirm-email#token={token}` |

Without a value, the page of that link offers only the app. A user with only a browser then cannot set up the server, accept the invite, set a new password, or confirm or change an email from the link.

## Write runtimes of the server

Never start the server with `--write-runtimes 1`: core has `after` hooks, and Ferrobase then does not start. The default is at least 2, also on one CPU core.

## Open before the switch: security checks

`security.yml` checked the old stack and is not on `v1`. The CI of `v1` has one of its checks, `pnpm audit`. These are open:

- **`govulncheck` of the Go modules:** nothing runs it on `v1`, which still has the Go CLI in `cli/`. It is needed while the Go code stays, and it goes when `cli/` goes.
- **The image scan (Trivy on the runtime image):** nothing runs it on `v1`, and `Dockerfile` and `docker-publish.yml` are still the old ones. Add a scan with the new image (release work, spec section 11a).
- **The review windows of the forks (`flash-list`, `drax`):** `check-fork-drift.ts` is in `legacy/` and nothing runs it. Port it or replace it.
- **The ignore list of the audit** (`.github/security-ignores.yml`, entries with `reason` and `expires`): the audit step cannot read it, so an advisory with no patch makes `check` red with no approved way to wait. Its three entries came with the tooling of the old stack: `node-forge` is not in the lockfile of `v1`, but `braces` and `picomatch` are. Design the new list when the first such advisory comes.
- **The weekly scheduled run:** a schedule runs only on the default branch. Add a schedule to the `v1` workflow at the switch.
- **The audit in each feature repo:** it runs only when the repo copies `docs/v1/feature-ci.yml`, which has the step.
- **`main`:** it keeps its `security.yml` until the switch.
