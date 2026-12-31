# Test harness on Ferrobase

This document lists each part of the test harness of today and gives its replacement on `v1`.

- **Ferrobase commit of this document:** `9d72e487`, the first pin. The pin of today is in `ferrobase-version.json`. `README.md:<line>` is the Ferrobase README at that commit. "Master spec" is `docs/specs/2026-11-30-ferrobase-design.md` at that commit.
- **tinycld:** branch `v1` at `7691cfb9`.
- **Feature repos (local checkouts, `main`):** mail `e6d0063`, drive `0410f6e`, calendar `92d4692`, contacts `84b73d8`, boards `b1ac4f8`, books `1def4cb2`, text `38ec152`, calc `4c0f5c1`, google-takeout-import `45d638a`.

## What Ferrobase has today

| Part | State | Evidence |
|---|---|---|
| `ferrobase test-server` | Built. A free port, a temporary data directory, the seed snapshot, `--prebuilt` | `README.md:1556`; run in the proof of `workspace.md` |
| Control routes: `settled`, `jobs-idle`, `clock` (forward only), `user`, `session` | Built | `crates/ferrobase/src/test_server.rs:356-367` |
| `@ferrobase/client/testing` (`startServer`, `signIn`, `signInAs`) for tests in Node | Built | `client/src/testing.ts`; 6 tests of the example passed |
| Captured mail and push | The server captures them. A test cannot read them: the ready line does not give the data directory. `test-server` ignores the settings `mail.*`, so a server test that needs a mail starts `ferrobase serve` with an SMTP server of the test: `packages/core/server/internal/automation/outgoing.test.ts` | `README.md:3275`, `README.md:3413`; `test_server.rs:118` |
| Reset to the snapshot, and routes that read mail and push | Not built. Planned | Master spec, line 548 |
| `ferrobase test e2e` and `@ferrobase/playwright` | Not built. Planned | Master spec, lines 552 and 553; `ferrobase --help` has no `test` command |
| `ferrobase check` | Not built. Planned | Master spec, line 499; `ferrobase --help` has no `check` command |

## The v1 harness

1. **One server for each Playwright worker.** All workers use one web build and one seed snapshot. Each worker has its own database. So a spec cannot change the data of a spec in another worker.
2. **Specs in one worker still share a database.** A spec that changes shared state gets a server of its own, or a reset to the snapshot (G27).
3. **Fixtures come from seeds.** A row that the UI cannot make goes in the `seed.ts` of the package that owns it, for the environment `test` or for a named environment. This replaces the superuser writes.
4. **Until G26 closes,** the base lane writes a small Playwright fixture on `startServer` of `@ferrobase/client/testing`. It stays in core, and G26 replaces it.
5. **The helpers are in `@tinycld/core/e2e-helpers`,** with the same names. The recipe "e2e helper" in `CONVERSION.md` shows how to use them. So a ported spec keeps its imports of the helpers. One import changes in each spec: `test` and `expect` come from the harness (`@tinycld/core/e2e-helpers`; in core, `tests/e2e/harness/test.ts`), not from `@playwright/test`, because only a fixture can give the address of the server of a worker (Plan 1, Task 5). Playwright reads them through Node, not through the Ferrobase build.
6. **A spec moves time with `server.clock.advance(ms)`,** not with a sleep. The clock never goes back, so a spec that moves it uses a second server. It moves the jobs, the schedules, the timers and the time of auth. A schedule of a test server is held: only a move of the clock or `server.cron.run` fires it (`tests/real-time-server.ts`). A server test waits for its jobs with `settleJobs(server)` (`packages/core/server/internal/test-server.ts`), which also moves the clock to the next try of a job that failed (G101). Each step past a minute costs more than it shows: see "Tests with jobs" in `CONVERSION.md`.
7. **A link in a mail has no port,** because the port of a server is not known before its start (`tests/e2e/harness/global-setup.ts`). A spec takes only the part after `#` from it.
8. **The harness watches each page during the test** (`tests/e2e/harness/frozen-page.ts`), also the pages of a context that the spec makes, in the test or in `beforeAll`. It does not watch during `beforeAll` itself, and not a browser that a spec starts itself. It asks each page for an answer every 500 ms. A page with no answer in 1.5 s is frozen:
   - The harness writes `frozen-page-<n>.txt` in the directory of the test in `test-results/`: the JS stacks, the CPU time of each process of the browser, the load and the free memory, if the browser process answers, and when the page answered again. One more file for each process has the state of its threads. On macOS these files need much CPU, so a run makes them for one freeze at a time, and a worker for two freezes at most. A record with no such files gives the reason. The spec of the watch freezes pages on purpose, and it takes no turn from the other specs. Each part starts with the time of its look, and says so when the freeze ended before the look did.
   - A page that waits in the browser gives no stack during the freeze. "The first JavaScript after the wait" can name the code that waited.
   - The test does not fail because of it, and the log has one line with `A page froze` after the name of the test. CI keeps the files of a run that passed too.
   - A held clock, a dialog, a navigation that waits for its server, a closed page and an offline context give no record. The harness does not see a freeze during such a dialog or navigation, and there is no limit for its time. It sees one after the navigation, also when the navigation failed or stopped. A change of only the address is no navigation.
   - A `debugger` statement stops a page in the e2e, because the debugger is on. The log then has the line `A page stops in a debugger`.
   - A test that failed gets one more look at its end.
   - A spec that freezes a page on purpose sets `test.use({ watchesFreezes: false })`.
   - **A slow disk did not freeze a page.** Do not test it again. On 2026-12-24, in 7 deletes and 6 copies of a clone, a drawer opened and closed 6,270 times. A write of 4 KB with `fsync` had a median of 15 ms, and took up to 5.5 s in a copy and 4.1 s in a delete. The longest turn of a page took 1.1 s, with no freeze.
   - **A known cause on macOS (2026-12-24):** the main thread of Chromium waits for the compositor, and the compositor waits for a tile. The thread that draws the tile has the lowest priority (`QOS_CLASS_BACKGROUND`) and gets no CPU on a busy machine. That it had no CPU is a conclusion from the signs; what waits for what is in the native stacks. It is not a fault of the page.
   - **How to recognise it:** the record says `No JavaScript stopped`, and the renderer has the state `R` and almost no CPU time. In the native stacks, the main thread ends in the offsets `+ 1857592`, `+ 1864248`, `+ 811728` (only Chromium 156.0.8078.4), and a `ThreadPoolBackgroundWorker` is in a drawing function, for example `CTFontDrawGlyphs`. Then make the load of the machine lower. Do not change the test.
   - **Provoked** with a page of a sliding text panel, under a load that comes and goes: 33 stops in 200 s, the longest 67 s. A constant load gave none. A launch switch of Chromium prevents it, but only the tests would have it: the owner decides (`task-freeze-watch-report.md` of lane 1a, "Round 5").
   - **What the frames wait for.** During a freeze, the harness takes a trace of 0.5 s and writes one line for each renderer with frames. For the first 3 freezes of a test, the trace stays beside the record as `frozen-page-<n>.trace.json`; `chrome://tracing` and Perfetto open it. A trace has the addresses of the pages, as the text record has.

     | The line says | Meaning |
     |---|---|
     | a commit is ready, and it waits for a pending tree | The picture of the known cause on macOS: the main thread waits for the compositor, and the compositor waits for the tiles of the picture before |
     | a commit is ready, and there is no pending tree | The compositor has a commit that it does not do. If the main thread waits for it is in the native stacks |
     | a frame waits for the main thread | The main thread did not answer the frame. The trace does not say why: a loop, or a wait, also for the browser. See the stacks |
     | a pending tree is not active | Often the tiles are not ready. No commit waits |
     | not decided | No frame in the trace, too few states, a state that changed, or no trace. The line gives the reason |

     The line does not say which page a renderer has. With more than one renderer, compare the process id with the other parts.

     The first trace of a browser gives nothing of a page that hangs (measured on macOS, also with a wait of 12 s). So the harness takes one empty trace at the start of the browser of each worker. It takes less than 0.1 s, and no test waits for it. When it fails, the log has one line with `A freeze in this worker can have no trace`. A browser that a spec starts itself gets no empty trace.
   - **Open: Linux.** A freeze in CI has no native record yet. There, look at the state and the time "ready with no CPU" of the main thread and of `ThreadPoolBackgro…`. The stack of a thread from `/proc/<pid>/task/<tid>/` and `/proc/<pid>/mem` needs `sudo`, and a test of it on Linux: a machine, or a CI job on a branch that freezes one page. It is not built.
   - **Two freezes in CI** (runs 51418787873 and 51582857733) were real, and never ended. In the second, no thread waited for a CPU and there was no thread `ThreadPoolBackg…`, so it is not the cause on macOS. Both have the same picture: a `fill` on a field of a sheet that had just opened, about 0.2 s before. The cause is not known.
9. **The browser draws nothing in advance** (`tests/e2e/harness/browser-args.ts`). `playwright.config.ts` gives the browser of the specs the switch `SmallerInterestArea:size_in_pixels/0`. Chromium then draws only the parts of a page that are in view. Without it, Chromium also draws 3000 px around the view.
   - **Why.** On macOS, Chromium draws these other parts on a thread of the lowest priority. The main thread can wait for that thread, and on a busy machine the thread gets no CPU. The page then hangs, also when the test does nothing wrong. A freeze with native stacks had this cause.
   - **What it does not do.** It goes around the wait and does not correct it. **The cause of the freezes in CI, on Linux, is not found.** The second freeze of the point above had no such thread, so the switch possibly does not help there. The watch and the trace stay on: a freeze with the switch still gives a record.
   - **The browser of a user has no such switch.** Nothing changes there, and a very busy Mac can still show the wait.
   - **Measured** on macOS, with a made load that came and went, and a small page with a panel that slides in. The number of stops over 0.5 s, without and with the switch:

     | Load in each period, time | Without | With |
     |---|---|---|
     | 2.5 of 3 s, 200 s | 33 | 0 |
     | 6 of 7 s, 200 s | 26 | 0 |
     | 2.5 of 3 s, 100 s | 4 or more | 0 |

     Limits: three pages for each side, and pages under one load stop together, so the stops are not independent. Not measured: our own specs, and Linux. In the two runs of 200 s, the side with the switch did not have the feature that Playwright sets. In the run of 100 s, both sides had it.
   - **The features of Playwright.** The last `--enable-features` replaces the earlier ones, so ours has a copy of the list of Playwright. `browser-args.spec.ts` compares the copy with the installed Playwright, and counts the parts that the browser draws. When it fails after an update, correct `PLAYWRIGHT_FEATURES`, or look for a new name of the switch in Chromium.
   - A `launchOptions` with `args` in a spec, or in the config of a feature, replaces the switch. Put `BROWSER_ARGS` of `@tinycld/core/e2e-helpers` in it too.

## How the uses were counted

- `Uses` is `<spec files> files, <calls> calls`. It counts each spec file with a call of the function, and each call, in `$V1/tests/e2e/` and in `tests/` of the nine feature repos. That is 478 spec files.
- "Helpers only" is a function that no spec calls, but that a helper file calls.

```sh
rg -lP "(?<!function )(?<![\w.])<name>\(" <dirs> --glob '*.spec.ts' | wc -l
rg -oP "(?<!function )(?<![\w.])<name>\(" <dirs> --glob '*.spec.ts' --no-filename | wc -l
```

## Exported helper functions

36 rows: 24 in `helpers.ts`, 10 in `e2e-setup-helpers.ts`, 2 in `realtime-release.ts`. `core/e2e-helpers.ts` has only re-exports.

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| `isPackageLinked` | `tests/e2e/helpers.ts` | 2 files, 2 calls | Keep. It looks for `packages/<slug>/manifest.ts` in the app | - |
| `shortcutStubInstalled` | `tests/e2e/helpers.ts` | 0; helpers only | Remove. The stub is a fixture package (see "Stub packages") | - |
| `skipWithoutShortcutStub` | `tests/e2e/helpers.ts` | 4 files, 4 calls | Remove. The e2e run always links the fixture packages | - |
| `skipWithoutFormsStub` | `tests/e2e/helpers.ts` | 2 files, 3 calls | Remove, as above | - |
| `skipWithoutReportsStub` | `tests/e2e/helpers.ts` | 33 files, 36 calls | Remove, as above | - |
| `appShell` | `tests/e2e/helpers.ts` | 12 files, 23 calls | Keep. It uses test ids of the shell | - |
| `packageScreen` | `tests/e2e/helpers.ts` | 3 files, 5 calls | Keep. The v1 shell must set `pkg-active-<name>` | - |
| `login` | `tests/e2e/helpers.ts` | 316 files, 558 calls | Keep the name. The Playwright fixture gives a browser session of the seeded user. Until then, sign in through the UI with the seed password | G26 |
| `signInAsCollaborator` | `tests/e2e/helpers.ts` | 26 files, 39 calls | Keep. A new browser context with the session of the second seeded user | G26 |
| `newInvitedUser` | `tests/e2e/helpers.ts` | 0; helpers only | Keep. It only makes unique names | - |
| `openMembers` | `tests/e2e/helpers.ts` | 1 file, 2 calls | Keep. It drives the UI | - |
| `sendInvite` | `tests/e2e/helpers.ts` | 0; helpers only | Keep. The form and the pattern of the link change with the v1 invite screen | - |
| `acceptInvite` | `tests/e2e/helpers.ts` | 0; helpers only | Keep. The accept page moves to the v1 route. The call of `trackRealtimeClients` goes away | - |
| `createInvitedUser` | `tests/e2e/helpers.ts` | 16 files, 20 calls | Keep for the specs of the invite flow. Another spec that needs its own user gets one from the fixture `newMember`. The control route `/_test/user` gives only a token, and a browser needs a cookie | G26 |
| `clearSession` | `tests/e2e/helpers.ts` | 5 files, 8 calls | `context.clearCookies()` and a clear of the browser storage. The refresh token is in an HttpOnly cookie (`README.md:44`), so a clear of the storage alone does not sign out | - |
| `loginAs` | `tests/e2e/helpers.ts` | 20 files, 36 calls | Keep. It signs in through the UI with a password | - |
| `navigateToPackage` | `tests/e2e/helpers.ts` | 280 files, 624 calls | Keep. The code that waits for Metro and for the redirect of `expo-router` is checked again on One | - |
| `openSettingsItem` | `tests/e2e/helpers.ts` | 10 files, 12 calls | Keep. It uses test ids of the shell | - |
| `shownReport` | `tests/e2e/helpers.ts` | 18 files, 26 calls | Keep. Move it to the report helpers | - |
| `inStatement` | `tests/e2e/helpers.ts` | 7 files, 18 calls | Keep. Move it to the report helpers | - |
| `waitForTableFit` | `tests/e2e/helpers.ts` | 20 files, 40 calls | Keep. Move it to the report helpers | - |
| `openAccountSecurity` | `tests/e2e/helpers.ts` | 2 files, 4 calls | Keep. It drives the UI | - |
| `clickSidebarItem` | `tests/e2e/helpers.ts` | 18 files, 49 calls | Keep. It drives the UI | - |
| `realtimeOutage` | `tests/e2e/helpers.ts` | 1 file, 1 call | Built, on the one socket `/ws`, which carries all sync: an outage stops more than the document. Call it before the page loads, and wait for `end()` | - |
| `setupStep` | `core/e2e-setup-helpers.ts` | 1 file, 1 call | Keep. It uses the step ids of the setup wizard | - |
| `expectSetupStep` | `core/e2e-setup-helpers.ts` | 0; helpers only | Keep, if the v1 wizard keeps its steps | - |
| `continueSetupStep` | `core/e2e-setup-helpers.ts` | 0; helpers only | Keep, as above | - |
| `skipSetupStep` | `core/e2e-setup-helpers.ts` | 0 | Keep, as above. No use in these repos; a use elsewhere is out of scope here | - |
| `continueSetupSteps` | `core/e2e-setup-helpers.ts` | 0 | Keep, as above | - |
| `completeSetupBySkipping` | `core/e2e-setup-helpers.ts` | 0 | Keep, as above | - |
| `setupWorkspaceName` | `core/e2e-setup-helpers.ts` | 0 | Keep, as above | - |
| `attachSetupLogo` | `core/e2e-setup-helpers.ts` | 0 | Keep, as above | - |
| `inviteFromSetup` | `core/e2e-setup-helpers.ts` | 0 | Keep, with `{ email, name? }` in place of `{ username, email? }` | - |
| `setupDone` | `core/e2e-setup-helpers.ts` | 0; helpers only | Keep, as above | - |
| `trackRealtimeClients` | `tests/e2e/realtime-release.ts` | 15 files, 31 calls | Remove. It works around the kept clients of the PocketBase fork. A Ferrobase client resumes with a session and a commit number (`README.md:2504`), and each worker has its own server | - |
| `settleRealtimeReleases` | `tests/e2e/realtime-release.ts` | 1 file, 1 call | Remove, as above. The one spec, `realtime-release.spec.ts`, tests this helper and goes away with it (approved by the owner, 2026-12-21) | - |

## Exported constants and types

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| `TEST_USER_EMAIL`, `TEST_USER_PASSWORD`, `TEST_USER_USERNAME`, `TEST_USER_NAME` | `tests/e2e/helpers.ts` | 3, 14, 18 and 8 files name them | Keep. The seed of core makes this user in the environment `test` | - |
| `TEST_COLLABORATOR_EMAIL`, `_USERNAME`, `_NAME`, `_PASSWORD` | `tests/e2e/helpers.ts` | 19, 2, 10 and 2 files name them | Keep. The seed of core makes this user | - |
| `LANDED_URL` | `tests/e2e/helpers.ts` | 0 | Remove. No spec uses it, and it holds a list of packages | - |
| `InvitedUser` (type) | `tests/e2e/helpers.ts` | Not counted | Keep | - |
| `CORE_STEP_IDS`, `SETUP_BACK_TEST_ID`, `SETUP_SKIP_TEST_ID`, `ONE_PIXEL_PNG_BASE64` | `core/e2e-setup-helpers.ts` | 1, 0, 0 and 0 files name them | Keep with the wizard helpers | - |

## Other shared e2e files

`core/e2e-helpers.ts` re-exports the first four rows.

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| `authStorageKey`, `authKeyInitScript` | `tests/e2e/auth-key-helpers.ts` | Not counted | Remove. The web session is a cookie, not a storage key | - |
| `readEmailLog`, `waitForEmailTo`, `extractFirstLink` | `tests/e2e/email-log-helpers.ts` | 9 files (4 in core, 5 in books) | The server captures each mail. The test server gives them to a spec | G27 |
| `test` with `p` and `freshMember`, `shareMember` | `tests/e2e/member-fixtures.ts` | Not counted | The fixture `newMember`, then `loginAs` | - |
| Report and web form helpers | `tests/e2e/report-view-helpers.ts`, `web-forms-helpers.ts` | Not counted | Keep. They drive the UI | - |
| The second deployment (`E2E_PORT_2`) | `playwright.config.ts` | 3 files | A second `startServer` in the spec that needs it | - |
| Short time windows by env (`TINYCLD_EDIT_EVENT_WINDOW_MS`, `TINYCLD_VERSION_IDLE_MS`) | `playwright.config.ts` | Each run | `server.clock.advance(ms)` | - |
| `webServer`, `e2e-serve.ts`, the seed before each run | `playwright.config.ts` | Each run | `ferrobase build` one time, then `test-server --prebuilt` for each worker | G26 |
| `tinycld-pkg test:e2e <files>` over more than one member | `package-scripts/` | Each run | One Playwright config in the app. Its `testMatch` has `tests/e2e/` and `packages/*/tests/` | G26 |
| `superuserClient` | `tests/e2e/reports-helpers.ts` | 3 files | Seeds for a write. For a read, assert on the UI, or read as a signed-in user | - |
| `createSecondUser` (superuser writes) | `text/tests/helpers/seed-multi-user.ts` | 11 files | The second seeded user (`signInAsCollaborator`), or `newMember` | - |

## Where the helpers are now

State after Task 19 of Plan 1. `legacy/tests/e2e/` has the old files. A lane that moves a helper or a spec changes these two sections in the same PR.

| Old helper | State |
|---|---|
| `isPackageLinked`, `appShell`, `packageScreen`, `login`, `signInAsCollaborator`, `clearSession`, `loginAs`, `navigateToPackage`, `openSettingsItem`, `clickSidebarItem`, and the `TEST_…` accounts | In `@tinycld/core/e2e-helpers` |
| `expectSignedInAs` | New in `@tinycld/core/e2e-helpers`. `login` and `loginAs` now open `/a/settings` (`SETTINGS_PATH`), not `/`: an e2e run has the fixture packages, so `/` opens `shortcutstub` |
| `createInvitedUser` as a set-up, `createSecondUser`, `freshMember`, `shareMember` | Replaced by `newMember` |
| `totp-helpers.ts` | Replaced by `totpCode` and `userWithTotp` |
| `trackRealtimeClients`, `settleRealtimeReleases`, `realtime-release.ts` and its spec, `auth-key-helpers.ts` | Deleted |
| `newInvitedUser`, `openMembers`, `sendInvite`, `createInvitedUser` for the invite flow | In `@tinycld/core/e2e-helpers`. The path of a link on the screen is `shownInvitePath`, and `acceptInvite` fills the page of the link |
| `openAccountSecurity` | In `@tinycld/core/e2e-helpers` |
| `email-log-helpers.ts` | Lane 1a, after G27 |
| `shownReport`, `inStatement`, `waitForTableFit`, `report-view-helpers.ts`, `reports-helpers.ts` | In `tests/e2e/`. The old helper files stay in `legacy/` for the specs that are there |
| `web-forms-helpers.ts` | `tests/e2e/web-forms-helpers.ts` has the helpers of the builder, `public-form-helpers.ts` those of publishing and of the public page. The old file stays in `legacy/` for the specs that are there |
| `e2e-setup-helpers.ts` of core | In `@tinycld/core/e2e-helpers`, from `tests/e2e/setup-helpers.ts`. `attachSetupLogo` takes a file of `drawPicture`, so `ONE_PIXEL_PNG_BASE64` is gone. `inviteFromSetup` takes `{ email, name? }`, because there is no username, and waits until the form is empty again; `shownInvitePath` then gives the link. `test.use({ seedEnv: 'test-setup' })` gives an owner whose setup is open. Its Team step is done, because the seed has three persons. With `test-setup-alone`, the owner is alone and the step is open |
| `package-terms-helpers.ts` | In `tests/e2e/`, for the specs of core |
| `rules-helpers.ts` | New in `tests/e2e/`: the rule builder, for the specs about the triggers and actions of a package |
| `first-frame-helpers.ts`, `slow-frames.ts` | In `tests/e2e/`, for the specs of core. `readFirstFrame` also reads the animations of the elements in the surface |
| `shortcutStubInstalled`, `skipWithoutShortcutStub`, `skipWithoutFormsStub`, `skipWithoutReportsStub`, `LANDED_URL` | Not moved. No spec needs them |

## Specs that are still in `legacy/`

The names are files of `legacy/tests/e2e/`, without `.spec.ts`. Some files hold only the cases that are left.

| Lane | Specs | They wait for |
|---|---|---|
| Base | `password-reset`: the mail goes out, and its link works | G27. `invite-links.spec.ts` covers the link itself, a bad token, and that the form gives the same answer for each address |
| 1a org | `demo-lead` | The demo screens of the lane, and G10 for the start |
| 1a org | `member-lifecycle`: the removal is done in `member-remove.spec.ts`, but not the case that renames a login | G17 |
| 1a org | `security-mfa` is done, but not its case with a passkey (old text: `git show origin/main:tests/e2e/security-mfa.spec.ts`) | Passkeys in Ferrobase |
| 1a org | `admin-sign-in-help` is done in `member-drawer.spec.ts`, but a case that reads the mail of the reset link is not | G27 |
| A lane of a package with mailboxes | `invite-flow` is done, but one case went away: a person who accepts an invite gets a mailbox. Write it in the package (old text: `git show origin/main:tests/e2e/invite-flow.spec.ts`) | The package |
| 1a org | The link in the mail that verifies or changes an email: no old spec. `email-links.spec.ts` covers the two pages with an unknown token, and with an answer of the spec | G27 |
| 1a org | `admin-role-access` (what a member sees) | The settings screens |
| 1b forms | `web-forms` (the two cases with a frame), `web-forms-rules` | The screens of the lane, and the fixture package of the forms |
| 1c reports | `reports-export-email`, with `reports-helpers.ts`, `report-view-helpers.ts` and the dialog `legacy/core/reports/components/export/ReportEmailDialog.tsx` | Email of a report: Task 15 of the lane, G14. The test reads the captured mail: G27 |
| 1c reports | `reports-live-top`, with the two helper files | A report that changes by itself: G64. Until then a reader presses Refresh (`tests/e2e/reports-view.spec.ts`). The cases of a live run in the other old specs wait for G64 too: see below |
| 1c reports | `sheet-swipe-refuse`: the two cases with a refused close. The other cases are in `tests/e2e/sheet-swipe.spec.ts` | The "Email report" dialog, which refuses a close: G14 |
| 1g settings and help | `admin`, `admin-role-access` (the other cases) | The screens of the lane |
| 1g settings and help | `admin-builds`, `auto-upgrade`, `settings-backups` | G16 |

No plan of a lane named `sheet-swipe-refuse` and `sheet-in-drawer` before. They are in 1c because both use the screens or the stub of the reports.

These cases of a live run have no v1 test. They wait for G64 (old text: `git show origin/main:tests/e2e/<spec>.spec.ts`):

| Old spec | Case |
|---|---|
| `reports-view` | a sale added in another browser shows in the open report |
| `reports-filter` | a live re-run of the same params keeps the row in view in place |
| `reports-groups-v2` | groups open when the report opens, Collapse all keeps them closed through a live re-run, and opened rows carry their label. `tests/e2e/reports-groups-v2.spec.ts` has it with no live re-run |
| `reports-scroll-anchor` | rows opening or arriving above a still list keep the row in view in place. `tests/e2e/reports-scroll-anchor.spec.ts` has the rows that open |

## Superuser writes

The paragraph "The one exception" of the workspace rules names these specs. On `v1`, a seed makes the row. No spec signs in as a superuser.

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| Makes users | `mail/tests/mail-shared-mailbox-admin.spec.ts` | 1 spec | Users in the seed of `mail` (`ctx.users.create`) | - |
| Makes a custom mail domain, because the provider is absent in CI | `mail/tests/mail-custom-domain.spec.ts` | 1 spec | A domain row in the seed of `mail` | - |
| Makes a verified mail domain | `mail/tests/mail-domain-rules.spec.ts` | 1 spec | A domain row in the seed of `mail` | - |
| Makes a verified mail domain | `mail/tests/mail-group-domains.spec.ts` | 1 spec | A domain row in the seed of `mail` | - |
| Makes a verified mail domain and posts a provider callback | One spec of another repo | 1 spec | Out of scope here | - |
| Makes one broken report | `tests/e2e/reports-share.spec.ts` | 1 test | A report row in the seed of core, only for the environment `test` | - |
| Makes about 60 rows for each list | `books/tests/e2e/list-paging.spec.ts` | 1 spec | Rows in a named seed environment of `books`, so other specs do not get longer lists. The spec starts its own server with `env` | - |
| Sets the setup markers of a book back | `books/tests/e2e/books-settings.spec.ts` | 2 tests | A named seed environment with a book that is not set up. A new server for each test, or a reset | G27 |
| Sets the terms state of a stub package back | `tests/e2e/package-terms-owner.spec.ts` | 1 spec | Done. The seed of `termsstub` has the decision, or none in the environments `test-terms` and `test-setup`. A test that decides takes its own server (`startSecondServer`) | - |
| Makes the wizard settings row and turns the stub off | `tests/e2e/package-terms-owner.spec.ts` | 1 test | Done in `tests/e2e/setup-steps.spec.ts`, with the environment `test-setup`. The test turns the stub off in Settings → Apps | - |
| Makes a comment with an old mark in the document | `text/tests/commentor-comments.spec.ts` | 1 test | None. `v1` starts with empty data, so no old comment exists. Removed on `v1` (owner, 2026-12-21) | - |

These specs also sign in as a superuser, but the paragraph does not name them. The package lane converts each one.

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| Reads the owner of a report, and reads sale rows | `tests/e2e/reports-shipped.spec.ts`, `reports-zone-record-panel.spec.ts` | 2 specs | Assert on the UI, or read as a signed-in user | - |
| Uses `termsSuperuser` | `tests/e2e/package-terms-blocked.spec.ts` | 1 spec | Done. The seed of `termsstub` has the declined decision, and the spec writes nothing | - |
| Reads the secret of the inbound mail webhook | `mail/tests/mail-attachments.spec.ts` | 1 spec | The seed sets a secret that the spec knows | - |
| Signs in as a superuser through REST | `text/tests/comments.spec.ts`, `suggestion-thread-flow.spec.ts` | 2 specs | Seeded users and rows | - |
| Install and first-boot specs | `tests/install/`, 3 specs | 3 specs | Package operations of Ferrobase have tests of their own. The `org` lane decides which specs stay | - |

**Raw writes of a signed-in user are not superuser writes.** A spec makes them with `auth.fetch` of `ownerOf` (`tests/e2e/harness/accounts.ts`), on the data API of the server, or with a route of a fixture package as the user. It does so only for a setup that the test is not about. A comment in the spec says why, in the form `// raw write: <reason>` (`scripts/spec-rules.mjs` reads it).

| Setup | File | Why not through the UI |
|---|---|---|
| 51 to 1,001 labels, for a log of more than one page and for its limits | `tests/e2e/audit-log.spec.ts` | The form makes one label at a time |
| A label that an API token made | `tests/e2e/audit-log.spec.ts` | A program makes it, and no screen does |
| An access to an app that was there and is gone, of a person with no name | `tests/e2e/audit-log.spec.ts` | The test is about its entries in the log |
| A setting with a secret | `tests/e2e/audit-log.spec.ts` | No screen of core stores one |
| Two report drafts of a user, with the route of `notestub` as that user | `tests/e2e/account-access.spec.ts` | No screen makes a report yet |
| Published, shared and draft reports, and one draft for a count that fails, with the route of `notestub` as the person who leaves | `tests/e2e/member-remove.spec.ts` | No screen makes a report yet |
| 500 comments, with the route of `notestub` as the member | `tests/e2e/comments.spec.ts` | A screen makes one at a time |
| A change of an account while its drawer is open | `tests/e2e/member-drawer.spec.ts` | The test is about the open drawer, not about how the other manager changes the account |
| More invites than the limit for one address | `tests/e2e/helpers.spec.ts` | The limit is for a client that names no address, and a page names one |
| A second set-up request of the owner | `tests/e2e/first-run.spec.ts` | No screen can send it. The server writes nothing |
| Reports and shares of a set-up | `tests/e2e/reports-helpers.ts` | The builder makes one report at a time |
| A person leaves a group, or the organization | `tests/e2e/reports-share.spec.ts` | The screens of the groups and of the members have their own specs |

## Stubs for unit tests

These are the files of `tests/` in the workspace root of the old stack (the directory that holds the clones of `main`). The rule stays: UI behavior has e2e tests, and a unit test is only for a very complex hook or for code with no UI.

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| Clipboard stub | `tests/expo-clipboard-stub.ts` | vitest alias | Remove. `v1` has no Expo module | - |
| Image stub | `tests/expo-image-stub.tsx` | vitest alias | Remove, as above | - |
| `expo-router` stub | `tests/expo-router-stub.ts` | vitest alias | Remove. `v1` uses One. A hook test that needs navigation gets it as an argument | - |
| Icon stub | `tests/lucide-react-native-stub.cjs` | vitest alias | Remove. A server test and a test of pure TS import no icon | - |
| Set-up file with module mocks | `tests/unit-setup.ts` | vitest `setupFiles` | Remove. The generated config that it replaces does not exist on `v1`. The server tests use a real server | - |
| Test of the member list | `tests/tinycld.packages.test.ts` | 1 test file | Remove. `ferrobase package check` finds the packages | - |

The `tinycld` repo has more stubs of the same kind in `tests/*-stub.*`. The same rule applies: a stub stays only when a hook test needs it.

## Stub packages

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| Scripts that write the packages `shortcut-stub`, two search stubs, `forms-host-stub`, `salesstub` and `termsstub` | `tests/scripts/scaffold-*.ts` | 5 CI steps | Fixture packages in the `tinycld` repo, in `tests/fixtures/packages/<name>/`. The e2e run links each one to `packages/<name>`. Ferrobase accepts such a link (`workspace.md`, row 1). Names have no hyphen: `shortcutstub`, `formsstub` | - |
| Sources that the report stubs register from Go | `tests/scripts/reports-stub/` | 5 CI steps | TS entries in the registry of core | G5 |
| Sources that the search stubs register from Go | `scaffold-search-stubs.ts` (removed) | 1 CI step | `defineSearch` and an entry in the slot `core.search`, in the fixture packages `searchalphastub` and `searchbetastub` | - |

A linked fixture package is outside `packages/`, but it is inside the app, so its imports find the `node_modules` of the app. A small package `fixt` with one route, linked in this way in the copy of `workspace.md`, gave exit 0 for `ferrobase build`, and its route was in the output.

**A link in `packages/` changes the base set of that directory for each command, also for `dev`.** A running `dev` finds a new link with no restart (`README.md:2169`), and its database then records the stub packages. When the links are gone, the next start on that database stops with `package_removed` (`README.md:1173`). So `scripts/e2e.mjs` and `scripts/fixture-links.mjs` have these rules:

- `pnpm run e2e` makes the links before the build of its `app` specs and removes them at its end, also after a failure or a signal. It then writes the type files again (`ferrobase types`). At its start it also removes links that a killed run left.
- One lock covers `packages/` and the build directories of a clone (`scripts/clone-lock.mjs`, file `.ferrobase/fixtures.pid`). An e2e run, `check`, `native-debug`, `prove-imports` and `lane.mjs add` hold it from start to end; `dev` holds it while it starts. `check` passes its hold to the `prove-imports` that it starts, and only a child of the holder can use it. That child starts no further build when `check` is gone.
- In one clone, only one of these runs at a time: a second one is refused with the process and command of the holder. `dev` cannot start during a `check` or an e2e run, and `check` and an e2e run with specs of core are refused while `dev` runs. Use another lane to do both.
- A lock of a process that is gone, or whose pid another process got, is taken over, so a killed run blocks nothing. If no run is alive and the lock still refuses, delete `.ferrobase/fixtures.pid`.
- A `ferrobase build` or `build-native` by hand takes no lock.
- A build that did not link the fixtures itself is refused while a link is there: the build step of `check`, `scripts/native-debug.mjs`, and `scripts/prove-imports.mjs` (web and `build-native`). A `ferrobase build` or `build-native` by hand has no such guard. The release build must do the same (`CONVERSION.md`, "Open items").
- The specs of `tests/e2e/core-alone/` are of the app with no package: the start page, the screens that list the apps, and the setup with no app to choose. They are the Playwright project `alone`, and `pnpm run e2e` builds the app for them into `../tinycld-build-alone` (the name of the clone, then `-build-alone`: `workspace.md`, "Two worktrees below one directory"), before it links the fixtures. A lane with a feature in `packages/` leaves them out, with a message.
- The command removes only links that go to `tests/fixtures/packages/`. It never removes a clone, and it stops when a clone has the name of a fixture.
- The command refuses to start while a `dev` server runs on the same app directory. It knows only a server that `pnpm run dev` started: that writes its process id to `.ferrobase/dev.pid`. To do both at one time, use a second lane directory for the e2e run.
- Only the specs of core need the fixtures. A run that names only specs of features makes no link. Thus `--skip-build` needs a last build of the same kind.
- `pnpm run dev` refuses to start while a link is in `packages/`. After a run that the system killed, delete the links.

The packages are `shortcutstub` (pages, with a guarded editor below `guard/`) and `notestub` (one page), for what needs two packages, and these:

- `notestub` also has server code and a collection: `notestub/notes` has an owner who can hand the notes over (`offboard: 'reassign'`), and the access to the package guards its writes. A person who has a note with the title "The only key" cannot leave with no new owner. A guest can manage no note, so when a guest is the new owner, the person who removes the leaver gets the notes. `tests/e2e/note-stub.ts` has the steps for its page. Each note has comments, with mentions: `tests/e2e/comment-steps.ts` has the steps for these.
- `searchalphastub` and `searchbetastub` give rows to the search. In `searchalphastub`, the word `fail-alpha` makes the search fail, and `flood-alpha` gives too many matches.
- `filestub` has the pages for the file viewer, a drop of files and a rendered document, with a viewer in the slot `core.previews` and a route that makes a document. It has no `nav`, so the rail stays as it is, and its specs open a page by its address at the sign-in.
- `livestub` has pages with a `yjs` field, for the live documents: the owner says what the other members can do. It has no `nav`.
- `automationstub` has a schema, server code, a settings screen, a help topic, and one page with a sidebar, for the automation. Its sidebar has the slot `core.sidebarAfterNavigation`, and `notestub` and `termsstub` each have an entry for it.
- `termsstub` has terms, and one of each thing that core hides until the owner accepts them. Its seed has a declined decision, but none in the environments `test-terms` and `test-setup`.
- `stepstub` has a step of the setup that can fail: a spec chooses how in `localStorage`, and without that the step does not show. It also has a part of the Team step, in the slot `core.setupTeam`, which can fail in the same way.
- `sharestub` has a `schema.ts`, a migration, share links and their public page. After a change of its schema, link the fixtures and run `ferrobase migrate generate --package sharestub --name <what>`. It is not released, so its first migration can also be made again.

No fixture depends on another one. A package with no page has no card in Settings → Apps, so an owner cannot hide it. A server test gets a copy of the app with one of them from `makeFixtureApp(name)` (`packages/core/server/internal/scratch-app.ts`), and makes no link. A new package with a `nav` goes last in the rail (`order`), because the first one is the start page of the app. A phone has four tabs, so the next package goes in the More drawer. A new fixture is a directory in `tests/fixtures/packages/`, whose name ends with `stub`: `pnpm-workspace.yaml` leaves these out of the workspace, because pnpm would refuse `pnpm run` while the link is there. So pnpm installs no dependency of a fixture, and `lane.mjs` refuses a feature repo with such a name. It has the files of a feature: `package.json`, `manifest.ts` and the `tsconfig.json` of "Types of a feature" in `CONVERSION.md`. Core code never names a fixture: `scripts/fixture-links.test.mjs` checks it.

- **Two places read the `tsconfig.json` of a fixture.** `tsc` reads it from the link, where `../../tsconfig.json` is the file of the app. The build of Ferrobase reads it from the real directory, where the same text is `tests/fixtures/tsconfig.json`, which extends the file of the app.
- **`pnpm run check` compiles each fixture as a feature** (step "tsc of the fixture packages"): it links the fixtures, runs `ferrobase types` and `tsc` for each one and for its `server/`, and removes the links. `notestub/lib/core-types.tsx` proves there that the types of core reach a feature: an `@ts-expect-error` line with no error stops the step. It also runs `ferrobase migrate check`, so a fixture with a `schema.ts`, as `notestub`, must have its migrations. `ferrobase migrate generate` needs the link of the fixture.
- To check one fixture by hand, while it is linked (in an e2e run it is): `pnpm exec tsc --noEmit -p packages/shortcutstub`.

This case had to wait for the fixture packages, and no spec has it yet:

- "Back" from `/a/connect` to a private page that is not the landing target. In `public-page-back.spec.ts` the page before is `/a/settings`, which is also the landing target, so that spec looks at each address.

## CI jobs

| Helper or pattern today | File | Uses | v1 replacement | Gap |
|---|---|---|---|---|
| Job `checks`: lint, types, unit tests, core isolation | `.github/workflows/ci.yml` (tinycld) | Each PR and push | One script of core: `ferrobase types`, `package check`, `migrate check`, `tsc`, biome, `ferrobase build`, `playwright --list`, core isolation | G29 |
| Job `go`: build and test of the server, core, the PocketBase fork and the CLI | `.github/workflows/ci.yml` (tinycld) | Each PR and push | Remove the server parts. TS server code has vitest tests on `@ferrobase/client/testing`. The Go CLI does not build on `v1` and has no job, because its `go.mod` needs `core/server/backup/format`, which goes with `core/server/`. No lane converts it: Ferrobase gets a remote command line (G34), and the commands of core and of the packages are then TypeScript, with vitest server tests | G34 |
| Job `e2e-plan`: selects the specs and the shards | `.github/workflows/ci.yml` (tinycld) | Each PR and push | Remove the job. Each PR runs all specs, in four shards with `--shard` (Plan 1, Task 7). `scripts/e2e-select.ts` goes to `legacy/`, and no job uses it | - |
| Job `e2e`: assembly, stubs, bundle, server, Playwright shards | `.github/workflows/ci.yml` (tinycld) | Each PR and push | Each of the four shards makes its own builds, which take about 16 s, then `test-server --prebuilt` for each worker. The last shard is the longest, because the tests with their own `seedEnv` go last: when it is too slow, add one more shard. Share `../tinycld-build` through an artifact when the build time matters | G26 |
| Job `e2e-result`: one check with a fixed name | `.github/workflows/ci.yml` (tinycld) | Each PR and push | Keep | - |
| Job `check`: assembly, types, unit tests, Go build and tests | `mail/.github/workflows/ci.yml` | Each PR to `main` and push | The script of core for the package `mail`, and the vitest server tests. The Go steps go away with the Go code | G29 |
| Job `e2e`: assembly, bundle, Playwright | `mail/.github/workflows/ci.yml` | Each PR to `main` and push | As the `e2e` job of `tinycld`, with the specs of `mail` | G26 |
| Step "Resolve sibling refs" | `mail/.github/workflows/ci.yml` | 2 jobs | The ref steps of `workspace.md`. The fallback is `v1` | - |
| Assembly with `@tinycld/bootstrap` | Both workflows | 5 jobs | The steps of `workspace.md`: core first, then the feature in `packages/<name>` | - |
| The Go toolchain, its cache, `go mod download` | Both workflows | 5 jobs | Get the pinned `ferrobase` binary and its client | G28 |
| Action `configure-test-env`: Playwright browser and web bundle | `.github/actions/configure-test-env/action.yml` | 2 jobs | The `e2e` job of the v1 workflows installs the browser itself, and `ferrobase build` replaces the bundle part. The action is not on `v1` | - |

### The jobs of `check` in the CI of core

`pnpm run check` on a computer runs all steps. The CI divides them between four jobs, and `scripts/check-run.mjs` has the list:

- `check-run` runs all steps but three, with `pnpm run check --ci-job check-run`.
- `unit-tests` runs the step "vitest run" in four shards, each on its own runner, with `pnpm run check --ci-job unit-tests --shard <n>/4`.
- `import-proof` runs `prove-imports.mjs` for the lists in `packages/core/exports/`. It makes the builds of the step "imports of the features" and also the native builds.
- `import-proof-testing` runs the step "imports of configs and specs".

The job `check` needs all four. It passes only when each one, and each shard, has the result `success`: a job that was skipped or cancelled is a failure. GitHub protects no branch of this repo, so a person must read `check` and `e2e-result` before a merge.

**The shards of the unit tests.**

- Vitest divides the files by a hash of their path, and not by their time. So a new file can move other files to another shard, and the shards do not take the same time.
- The log of a shard says how many files it has: `ok      vitest run: shard 1/4: 145 of 578 test files`. A shard with no file fails (`tests/shard-sequencer.ts`).
- `scripts/check-run.test.mjs` compares the matrix with the total in the command. It also divides the real list of files, and each file must be in one shard. To change the number of shards, change both numbers in `ci.yml`.
- A shard starts from a new clone and makes its own build of the server. A test must not need a file that another test, or another step of `check`, makes. The step writes the type files, and the install writes the pages of the native editors and the files of the PDF viewer.

### The speed of a run

**Do not compare the speed of two commits by the time of a job.** The runners of GitHub differ by about 1.5 for the same tree. On 2026-12-24, one tree took 720 s and 1,020 s in `check-run`, which had the unit tests then, and another tree took 681 s and 937 s. In such a pair, almost all test files and all long steps change by about the same factor.

The jobs and the shards of one run can also be on different processors. So **do not divide the time of a step by the time of a step in another job**, for example Vitest by `tsc`. The first step of `.github/actions/ferrobase` prints the processor (`lscpu`, `nproc`).

- **For the unit tests, compare each test file with itself.** The log has the time of each file. For a pair of logs, take the files that are in both and need 0.5 s or more, and divide the two times of each file. The median is the factor of the runners. A file far from the median shows a change of its test or its code. In two pairs of logs of that day, one of them with the same tree, the median was 1.44 and 1.50, and 8 of 10 files were between 1.1 and 1.9: so a small change does not show. Do this for each shard, because each shard has a runner of its own.
- **For the steps of `check-run`, compare the ratio of two steps of the same job,** for example "biome check" divided by `tsc --noEmit`. It was between 0.29 and 0.36 in 22 logs of that day, so a change below about 20 % does not show. The time of a step is the difference between its line in the log and the line of the step before it.

## Not verified

- No Playwright spec ran against `test-server` for this document. The run of `workspace.md` proves the start, the parallel servers, the prebuilt build and the vitest harness.
- How a spec gives a package setting or a secret to `test-server`. The command has no `--set` flag.
- The time of a full e2e run with one server for each worker.
- A native e2e run is not part of the transition.
