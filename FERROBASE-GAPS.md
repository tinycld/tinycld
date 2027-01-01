# Ferrobase gaps

Each Ferrobase function that is missing or slow has one file in `docs/v1/gaps/`. This file has the rules and the work that follows a gap.

## Rule

- Ferrobase can change for a bug fix.
- Ferrobase can change for a feature that is generic, or that is a natural addition and useful to other apps. Such a feature gets TS bindings.
- All other code is TS in a TinyCld package.
- TinyCld-specific code never goes into Ferrobase.
- Do not use Rust for TinyCld-specific code. A Rust package for TinyCld needs the approval of the owner for that case. If a lane finds such a need, the lane stops and gives the case to the owner.
- Ferrobase work runs as lanes in the Ferrobase repo, under the rules of that project.

## Gap files

The file of the gap `G231` is `docs/v1/gaps/G231.md`. Its number is its name. When two lanes take the same number, git shows a conflict on the file: one of them takes another number.

`node scripts/gap-index.mjs` prints the table of all gaps. `--open`, `--switch yes` and `--lane drive` show a part of it. No file holds the table.

A file starts with its front matter:

```
---
id: G231
title: One line: the function that is missing or slow
lane: drive
switch: no
state: open
fix:
---
```

- **lane:** the owner of the gap (see "Owners"): `base`, `1a` to `1g`, the slug of a feature, `base-controller`, `ferrobase-mail`, `none`, or `unset`.
- **switch:** is it a condition of the switch? `yes`, `no`, or `unset` while nobody decided it. `switch: yes` is a decision of the owner; only the base controller writes it.
- **state:** `open` (Ferrobase does not have all of it), `fixed` (merged in Ferrobase, and not in the pin or not proved here), or `closed` (in the pin, or not needed).
- **fix:** the commit of Ferrobase that `fixed` or `closed` means, or empty.

Then the sections:

- `## Need`: the function that is missing or slow.
- `## Generic?`: `yes` for a Ferrobase addition. `no` for TS in a package.
- `## Waiting lanes`: the lanes that wait for the function.
- `## Brief`: the path of the brief, in `docs/v1/briefs/` or in `ferrobase-control/`, which is the directory beside the Ferrobase repository.
- `## State`: the history in words: `open`, `brief written`, `in a lane`, `merged at` with the pin that has it, `merged, not in the pin` with the merge commit in Ferrobase, `merged there, not proved here` (the pin has it, but no commit or test here shows that it meets the whole need), or `not needed`. A gap with `merged at` can have interim code that a lane still has to remove.

`scripts/gap-numbers.mjs` checks the front matter, and that each gap number in the code and in the documents has its file.

## Owners

Decided by the owner (2026-12-21). The owner of a gap is the lane that adds it to Ferrobase when that lane ports: it writes the brief if there is none, takes it to the Ferrobase controller, and does the TinyCld side when the change merges. The other waiting lanes use the result. A lane is not done while a gap that it owns is open, unless the file of the gap says that an interim is sufficient. The field `lane` of each gap file names the owner.

G5 and G25 have one brief, so they have one owner. The retrofit of G20 in `uploadFile` of core is work of the `drive` lane.

## Open work for what the pin has

The pin `6fcd7676` has these. The lane does the work, and removes the row.

| In Ferrobase | Work | Lane |
|---|---|---|
| G78: the share links of a person who leaves | A link has two fields (owner decision, 2026-12-23): `created_by` says who made it and never changes, and `owner` says who holds the access. At a transfer, `owner` goes to the heir. At a delete with no transfer, close the link, because it gives access that the leaver held. Delete no row that only tells who did something: the row of the user stays, so that the work stays attributed. Each package that has a `share_links` collection does this for its own links, in `hooks.offboard`: see "Share links" in `CONVERSION.md`. Lane 1f ran that recipe both ways with an open session of a visitor. Each package tests the same with its own links. Each package also gives `ownerCanHold` with `shareOwnerCanHold` in its `findIn`, and proves it with `suspendOwner` of `proveShareContract`: a package without it has open links of disabled people and of guests | Each package with links |
| G19: `ctx.client` | The lanes in the row of G19 add the limits for each network to their routes, as the web forms do. The share links have them: `drive` and `boards` use `answerShareRequest` of "Share links" in `CONVERSION.md` | The lanes of the row, not 1b |
| G82: the native audit of records | **Decided on 2026-12-24: our own collection `core/audit_logs` and its hook stay.** The native audit has no events of our own, no redacted value, and a query names one collection only. It also gives a manager no row of a record that the manager cannot read. See "The native audit of records" in `CONVERSION.md`. Decide again when Ferrobase has the read side that G82 asks for | 1a |
| G25: a feature imports core | The tests of automation, of the hosts of the forms and of the branding still run the code of a feature in the server code of core, or give its objects through a global. A new test uses the package `widgets` with an import of core, as `packages/core/server/internal/webhooks/index.test.ts` does. Or it uses a fixture package with `makeFixtureApp`, as `packages/core/server/automation/package-entry.test.ts` does. `scripts/bench-automation.mjs` also gives the objects of `widgets` through a global. It can import core now, with `core` in the `peerVersions` of its manifest | 1b, 1d, 1g |

## Waits for G154

G154 (queued in Ferrobase): the server refuses a write whose row a call could not read back. These columns have no limit of their own until then, because no screen makes a large value. Only a hand-made client can.

- `core/settings.value`: numbers, switches and the state of the setup. Only an owner or an admin writes it.
- `core/user_preferences.value`: small choices, such as the theme, the order of the packages and the switches of the notifications. Each user writes it.

## Next pin raise

The PR that raises the pin does these steps, with the steps in "The version pin" of `docs/v1/workspace.md`. A step applies when the new pin has its change.

| Change in Ferrobase | Work in this repo |
|---|---|
| G9: sign-in with a username | Do the steps in "Open until G9 merges" of `docs/v1/README.md`: the label of the field `identifier`, its message in `loginSchema` (`packages/core/shared/internal/lib/sign-in-schemas.ts`), and the test with the text `G9` in `tests/e2e/sign-in.spec.ts`. Then remove "The sign-in takes an email only" from `CONVERSION.md` |
| G38: Flow types in each package (#131 of Ferrobase). The base lane confirms which pin has it. With it, `build-native` ends well on iOS and Android with both packages | A PDF preview on native with `react-native-pdf`, in a new binary. Build and run `react-native-blob-util` and `react-native-pdf` on iOS and Android. Correct their rows in `docs/v1/native-trial.md`. Draw the PDF in `packages/core/client/file-viewer/PdfCanvasViewer.native.tsx`, one code for both platforms, and move `application/pdf` out of `WEB_ONLY` in `packages/core/client/internal/file-viewer/default-previews.ts` |
| G40, the open part: `dev` answers while a native build writes its files | Run `node scripts/native-debug.mjs` for each platform while `dev` runs with both. Then remove the text with G40 in step 4 of "How a lane works" in `CLAUDE.md`, the comment about the build order in `scripts/native-debug.mjs`, and "Order of the commands" in `docs/v1/native-trial.md` |
| React Native 0.89 | Do the check of an underline on Android in "The version pin" of `docs/v1/workspace.md`. Then correct "Underlined text on Android" in `docs/v1/native-trial.md`, and remove the item from `CONVERSION.md` |
| G26: `test-server` holds the limits of auth off, with a switch for a spec that tests them, and `/_test/stats` or `/_test/mail` shows a mail that was dropped. Coming, not merged | Remove `trustProxy` from `start` in `tests/e2e/harness/test.ts`, and in `accounts.ts` `nextAddress`, the `fetch` of `authOf` and `withMailLimitText` with its text. In `helpers.spec.ts`, remove the test of that text and the test of a client that names no address, and keep the test with 31 invites. Then correct "The user" in `CONVERSION.md` |
| The routes below `/_test/` need a control token, from the `ready` line, in a header. Coming, not merged | The client helper (`@ferrobase/client/testing`) sends it. Search `tests`, `packages`, `lib` and `scripts` for a direct call of `/_test/`. On 2026-12-22 there was none |
| G99: `ferrobase types` starts with no `tsconfig.ferrobase.json` | Remove `startProjects` from `scripts/type-files.mjs` and its calls in `scripts/lane.mjs` and `scripts/check.mjs`, and the empty file from `package-imports.test.ts`. Then correct "Types of a feature" in `CONVERSION.md` |
| G77, the open part: `client.only`, so that the server build refuses client code. In the pin (Ferrobase #155), not used here | Name `client/` as the client folder of core in `packages/core/manifest.ts` (proposed: `client.only: ['client/']`). Import a client file in `server/index.ts` for a moment, and see `client_code_imported` with the chain. Keep the rules of `scripts/core-layout.mjs` that the build does not have: plain `react` in server code, the internal files, the list of packages and the purity of `shared/` |
| G73: an origin of a setting joins `connect-src`, or the server warns | Give the origin of `sentryDsn`. Then remove `FERROBASE_HTTP_CSP` from "Error reports of the app" in `docs/v1/README.md`, and correct the text of Settings → Error reports and the help topic `error-reports` |
| G80: the `eval` warning of a library | Run `ferrobase build-native` for both platforms, and see no warning |
| G81: no reload in the start of the Android app | Start the app and add a route file 0.5 s later, five times. Then remove the item with G81 from "The binary" of `docs/v1/native-trial.md` |
| G113: `publicUrl()` | Make the link of a mail from a job with `publicUrl()` |
| G82, the open parts: the batch insert from a hook, and the read side of the native audit | Look again at "A write of many records" in "Go hook to TS hook" of `CONVERSION.md`. Look also at `user` in an `after` hook on `users` for a change by a manager, and correct the recipe. Each time, `packages/core/server/org-audit.test.ts` must pass: it holds the rule for `user` |
| G89: the members of a group with more than 10,000 | Load the members by pages, and search the persons on the server, in `GroupMembers.tsx` and `use-groups.ts` (`packages/core/client/internal/components/settings/groups/`). Remove `MembersFailure` with its limit, its test in `tests/e2e/groups.spec.ts`, and the limit in the help topic `groups` |
| G90: counts for more than 1,000 groups | Read all counts in `packages/core/client/internal/lib/groups/use-member-count.ts`. Remove `CountsFailure` from `GroupList.tsx` or correct its number, and do the same for its test and the help topic `groups` |
| G91: a pin with a newer One | Read `HybridOneImageManipulator.kt` again. When it decodes a small picture at once, remove `MAX_ANDROID_PIXELS` and `MAX_ANDROID_MEGAPIXELS`, their test and the sentence in the help topic `personalizing-your-avatar`, and try a turned photo of 48 megapixels on Android |
| G84: server code reads the facts of the fields | Remove `packages/core/server/internal/automation/core-shape.ts`, its test `core-shape.test.ts` and the field `schema` of `AutomationParts`. Then change "Registry registration" in `CONVERSION.md`. `userRoles` (`packages/core/server/internal/automation/catalog.ts`) reads `core-shape.ts`: before you remove the file, make `userRoles` take its list from `auth.roles()`, or put the list in another place. For the forms: `provideFormHost` refuses at load a host whose computed built-in column over rows has no field write rule. Then correct "A form host MUST have this rule" in "Computed field" of `CONVERSION.md` |
| `auth.roles()` in server code (`{ roles, managerRoles, firstRole }`). Coming, not merged | Make the body of `userRoles` (`packages/core/server/internal/automation/catalog.ts`) a call of `auth.roles()`. Then correct "Registry registration" in `CONVERSION.md`, which says that the list is of the build |
| G59: `search` of `find` in server code | In `packages/core/server/search/define-search.test.ts`, give the two packages an index and use the example of "Search" in `CONVERSION.md` in place of the filter in code. Prove with the real engine that a word in too many rows gives the code `too_many_rows` in `run`, and the reason `too_many_matches` to the client: today a test only throws an error with this code. Then correct "Write it after G59" there |
| G92, G93 and G107: the new load of a runtime, and the limit of a transaction | When a pin changes one of them, run the repro of its row again. Then correct "Storage limit" in `CONVERSION.md`: the limits of a part, and the wait after a hook that passes its limit. |
| G94: a native download to a file | Make the body of `downloadToFile` (`packages/core/client/internal/lib/download-to-file.native.ts`) a call of it, and no other file. Remove the parts, `gc()`, the limit of 8 MB for Android and the entry of the file in `biome.json`. Keep one text for each failure, and no address in a log. Then correct "File field" and "Share links" in `CONVERSION.md`, and run "Download and save of a file" of `docs/v1/native-trial.md` again on both platforms |
| G95: a save dialog on Android | Use it in `packages/core/client/internal/lib/device-file.native.ts`, beside the share sheet |
| G97: the name in a signed URL | Give the name in `signedAddress` (`packages/core/client/file-viewer/download.ts`). In `device-file.ts`, look again at the new tab. Then correct "File field" in `CONVERSION.md` |
| G100: a package enqueues a job of another package | `requestClassification` (`packages/core/server/internal/classifier/request.ts`) enqueues the job of core directly. Then remove `start` of `provideCore` (`packages/core/server/internal/classifier/entries.ts`). The collection `classifier_requests` can go only when something else does its work: with it, a user waits for one result of a record at a time, and the daily job finds the requests with no end |
| Each new pin, until G101 merges | Run `packages/core/server/internal/test-server.test.ts`: `settleJobs` reads the internal table `_jobs` |
| G101: `server.jobs.drain` and `server.jobs.list` | Remove `startWithJobs` and `settleJobs` from `packages/core/server/internal/test-server.ts`, with `test-server.test.ts`. Search the tests for `_jobs`: `deliver.test.ts`, `retention.test.ts` and `storage-source.test.ts` read it too. Then correct "Tests with jobs" in `CONVERSION.md` and the clock in `docs/v1/test-harness.md` |
| G105: a route does not stand behind the hooks | Write a test again for a route call while the hooks of 50 new users run. Then remove the waits for `server.hooks.settled()` that name G105 in `classifier.test.ts` and `calls.test.ts` |
| G88: durable `after` hooks | The rules of each collection start in an `after` hook, as those of `users` do (`engine.ts`), and not in a `beforeCommit` hook. The build refuses `hooks.after` of a `hooks` that a package gives (`after_hook_fingerprint`), and `hooks.beforeCommit` does not have this rule. So a function of core, in a file that imports `hooks` itself, must bind each collection that a package registers. By Ferrobase, the collection can be a variable there. Not proved here: that a hook of core can be on a collection of a package, and what its `db` may then read. Then `MAX_EVENTS_OF_WRITE` (`packages/core/server/internal/automation/limits.ts`) and the refusal `too_many_records` go away. Today one write makes one `after` run for each record, and a run above 10,000 that wait is dropped (`--after-hook-backlog`). So first prove with 20,000 records in one write that each one gets its rules one time, and measure the time: at G105, each run pays for the load of the bundle. Then correct "A large write" and "Open items" in `CONVERSION.md`. Remove there the rule that no package puts a `delete` or `update` trigger on three collections of core, and the row for the `calendar` lane |
| G115: the JSON of `jobs.enqueue` and of the changes | Measure the hook again (`large-write.test.ts` with a lower `FERROBASE_SERVER_CODE_BEFORE_COMMIT_LIMIT_MS`), and raise `MAX_EVENTS_OF_WRITE` when it is still there. Then correct "A large write" in `CONVERSION.md` |
| G166: an event for an `ack` | Remove the timer of `pending` in `packages/core/client/internal/lib/realtime/document-rooms.ts` (`checkTimer`), and read `pending` at the event |
| G104: a secure store on a phone | Make `openDraftDevice` (`packages/core/client/internal/lib/editor/warm/draft-device.native.ts`) give the calls of the store, and change no other file. `removeLostTexts` then deletes the folder `tinycld-drafts`, and its test follows. Run the steps of "The files of the drafts" in `docs/v1/native-trial.md` again on both platforms: a draft comes back after a stop of the app, and after a sign-out a search for the typed text in the data of the app finds nothing. Then correct "A text that is not saved" in `CONVERSION.md` and the last part of the help topic `text-editor` |
| G117: the files of `public/` and `/api/files/…` in `dev` | Open a document of `HtmlSurface` with an image of `/api/files/…` in `dev`, on web and on Android. Then remove the item with G117 from `CONVERSION.md`, and the sentence on `dev` at "A signed address". Remove step 1 of "A rendered document on Android" in `docs/v1/native-trial.md` |
| G128: a press on a push on Android | Run the steps with "not possible (G128)" in "Notifications of the phone" of `docs/v1/native-trial.md`. The app needs no change: it reads `path` and `user` of the push as on iOS. Give the channel in the config of `@ferrobase/native`, and remove `setChannel` from `device-notifications.ts` and `device-permission.ts` if it is not necessary. Call `removeDeliveredNotifications`, or see that the client does, and correct `cleanUp` in `local-notifications.ts`. In the help topic `notifications.md`, remove "On Android, notifications that show already can stay on the lock screen after you sign out". Then remove the item from `CONVERSION.md` |
| G123: `fields` and `maxBytes` | **Breaking:** a `db.find` of server code that gives more than a quarter of the memory of the call (about 4 to 13 MiB works today) throws `result_too_large`. So look at each `db.find` and `tx.find` that reads many rows, and give it `fields`, or a `maxBytes` of its own. With `expand`, `maxBytes` is a `TypeError`. Then put `maxBytes` on the text fields that a client writes. Our hooks count characters, and `maxBytes` counts bytes: 200 characters can be 800 bytes. So a bound that is the same number refuses texts that are good today. Keep the hook where the user must see a limit in characters. The new `CHECK` needs a migration, which fails and rolls back when a stored text is too long. The limits of a rule (`RULE_LIMITS` in `packages/core/shared/internal/lib/automation/rule-size.ts`: 100 actions, 1,500 values, 65,536 characters) stay because of the time of our own hook on a slow machine, and the owner wants them gone. G120 does not remove them: the copy of the row is no longer the main cost. Make the hook faster to raise them. Keep a large margin: after `hook_timeout`, the client does not send the write again, and the person sees the error. Last, use `fields` in the reads of the lanes in the row above, and correct "Give each text and json field of a searched collection a largest size" in `CONVERSION.md` |
| G127: a write that is sent again after `hook_timeout` says so | The client of `661dfb358` does not send a write again after `hook_timeout`. `inTime` in `packages/core/server/internal/automation/largest-rule.test.ts` keeps its watch of the log, because a job starts again after it |
| G119: the bytes of a thumbnail | Use it in the helper that puts images in a document, and in the list of a share page. Then correct "Give an image as `data:`" and "Share links" in `CONVERSION.md` |
| G130: a `db.transaction` with no key in a job. Today a second attempt gets the stored answer of the same place, and the callback does not run | Look again at the fixed key of `ctx.write` and at its one call for each attempt (`packages/core/server/internal/automation/run-action.ts`) |
| G131: `user_changed` | Test "Sign out everywhere" in a tab of user A with an old token after user B signed in in another tab: B stays signed in, and A does not read that it worked. Look at the other requests that can fail with `user_changed` now. Then decide if the new result of `signOutAll` needs a text of its own |
| Each new pin, until G105 merges | Run the repro of G105 one time, and send the numbers to Ferrobase |
| `ferrobase seed` after a pull with a new migration: today it stops with `seed_migrations_pending`, until `dev` or `serve` starts one time on that data directory. In the lane `dev-fixes`: the error names the command, or the seed applies the migrations | Seed an old data directory, and write in `docs/v1/workspace.md` what to do after a pull |
| G212: a relation to a collection of a Rust peer | Make the ids of `mail/arrivals` relations, and remove the hook on the mailbox delete |
| G120: a `before` hook does not pay for a large `json` field that it does not read | Raise the limits: `DEFINITION_MAX_BYTES` (32 KB, `definition-size.ts`), `RECORD_FIELDS_MAX_BYTES` (256 KiB, `record-size.ts`) and `RULE_LIMITS` (`rule-size.ts`). Measure again with `definition-limit.test.ts` and `host-hooks.test.ts` of the forms and a lower `FERROBASE_SERVER_CODE_HOOK_LIMIT_MS`. Then correct `docs/v1/forms-speed.md` |
| G216: the types of a package whose name is an export of `ferrobase:server` | Remove the step: `serverExports`, `renameBindings` and `withGeneratedBindings` of `scripts/type-files.mjs`, their calls in `check.mjs`, `e2e.mjs`, `lane.mjs` and `build-warnings.mjs`, and their tests. Then remove the item with G216 from "Types of a feature" in `CONVERSION.md` |
| G201: the threads of a folder | Read the list from the thread rows behind `use-thread-list` of `mail`, and count a page in threads | `mail` |
| G202: send as a mailbox | Add the rule actions "send" and "forward" of `mail`, with the check of an automatic mail | `mail` |
| G203: a new user gets the mail account at once | Add the e2e of an invite: the new user has an address | `mail` |
| G204: a test network and a captured transport | Add the e2e of a pending domain, its DNS records and a sent mail | `mail` |
| G205: the import of a raw message | Do the import from Gmail, and deliver the demo mail of a person with it | `mail`, the import from Gmail |
| G206: the delete of a message | Add "Delete for ever" and "Empty trash", and delete a large mailbox in parts | `mail` |
| G207: a filter on a keyword | Add the labels of `mail` | `mail` |
| G208: no built-in push | Set it, and remove the hook that sets `notify` of a profile | `mail` |
| G209: a manager reads mailboxes and members | Add the list of all shared mailboxes and the mail panel of a person, and no longer add the maker of a mailbox as an owner | `mail` |
| G210: the thread of a draft | Show the draft mark in the list of threads | `mail` |
| G217: the audit of the collections of `mailproto` | Log the create, rename and delete of a mailbox, and remove the hooks that the native audit replaces | `mail` |
| G219: a person leaves a shared mailbox | Add the action "Leave" to the drawer of a mailbox, and remove the text "ask another owner" | `mail` |
| G220: an app refuses the reads of a built-in package | Add the e2e of the level `none`: no mail by sync, and remove the line on the open reads from "Package access" in `CONVERSION.md` | each package on a built-in package |
| G221: the subject and the senders of a thread | Change the one function that gives the texts of a list row, and its test | `mail` |
| G226: a deleted address stays as a closed row | Show no closed address as one that a person can use (addresses of a mailbox, "My email", the choice of a sender), and remove the sentence of the help | `mail` |
| G228: `request.signal` of a route | Give it to the `fetch` of the picture route | `mail` |
| G229: the level of a person in `mailproto` | Give the level of Mail, and test the push, submission, IMAP and the reads for `none` and read-only access | `mail` |
| G223: a user-only `exists` | Measure the resume again, and remove the costs of the term from "Package access" in `CONVERSION.md` | base |
