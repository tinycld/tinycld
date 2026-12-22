# Ferrobase gaps

This list shows each Ferrobase function that is missing or slow.

## Rule

- Ferrobase can change for a bug fix.
- Ferrobase can change for a feature that is generic, or that is a natural addition and useful to other apps. Such a feature gets TS bindings.
- All other code is TS in a TinyCld package.
- TinyCld-specific code never goes into Ferrobase.
- Do not use Rust for TinyCld-specific code. A Rust package for TinyCld needs the approval of the owner for that case. If a lane finds such a need, the lane stops and gives the case to the owner.
- Ferrobase work runs as lanes in the Ferrobase repo, under the rules of that project.

## Columns

- **ID:** `G` and a number.
- **Need:** the function that is missing or slow.
- **Generic?:** `yes` for a Ferrobase addition. `no` for TS in a package.
- **Waiting lanes:** the lanes that wait for the function.
- **Brief:** the path of the brief.
- **State:** `open`, `brief written`, `in a lane`, `merged` or `not needed`.

## Gaps

| ID | Need | Generic? | Waiting lanes | Brief | State |
|----|------|----------|---------------|-------|-------|
| G1 | A package can have the name `core`. The built-in schema gets another name. | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/free-core-name.md` | brief written |
| G2 | A JS package can have the name `mail`. The Rust mail package gets the name `mailproto` (crate `ferrobase-pkg-mailproto`, cargo feature `pkg-mailproto`). | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/mail-package-rename.md` | in a lane |
| G3 | The app project declares extra fields on `users`, with field rules. | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/app-user-fields.md` | brief written |
| G4 | A user must change a temporary password at the next sign-in. Decided by the owner (2026-12-21): links only (invite and reset); the temporary password that an admin sets goes, so Ferrobase needs no change. | yes | None | `/Users/nas/code/ferrobase-control/prep/must-change-password.md` | not needed |
| G5 | A JS package declares a registry (data or function), and its peers give entries. One form runs in the write transaction. The package that declares the registry can address the collections that an entry names, as `dav` does. **The brief covers** the declaration of the registry, the entries of the peers, and a form that runs in the write transaction. **The brief does not cover** the access of the declaring package to the collections that an entry names, and the checks and limits for each entry. | yes | Phase 1 area lanes `org`, `forms`, `reports`, `automation` and `search`; the package lanes | `/Users/nas/code/ferrobase-control/prep/package-imports.md` | brief written |
| G6 | Passkeys (WebAuthn) for sign-in and as a second factor, with a hand-over from the system browser to the native app. | yes | Lane 1a (sign-in, account security) | None | open |
| G7 | The server is an OAuth provider: device grant, code grant with PKCE, scopes for each package, and a grant that a user can revoke. | yes | `org` lane; the CLI | None | open |
| G8 | Web Push (VAPID) to browsers, beside APNs and FCM, through `push.send` and the device routes. | yes | `notify` lane | None | open |
| G9 | A package gives more sign-in names for a user (a resolver), for the web sign-in and for Basic. | yes | Lane 1a (sign-in); `mail` lane | None | open |
| G10 | Server code makes a user with an email and a role from a public route, after a code by mail, and starts a session for that user. It can also start a session for a user that exists, with no code (a shared demo account). | yes | `drive` and `boards` lanes (share links); `org` lane (demo) | None | open |
| G11 | A package sets `frame-ancestors` for its own public pages, for each request. | yes | `forms` lane; `boards` lane | None | open |
| G12 | Server code cleans HTML with an allow list of tags, attributes and URL schemes (a Rust primitive). | yes | `text` and `calc` lanes | None | open |
| G13 | Server code runs a read-only SQL statement with the read rules and the field rules of a user on each table. | yes | `reports` lane; `books` lane | None | open |
| G14 | `mail.send` takes attachments, Cc and Bcc, and a name for the sender and the recipient. | yes | `reports` and `automation` lanes; `books` lane | None | open |
| G15 | The server upgrades operator packages on a schedule, in a time window that the operator sets, and goes back when an upgrade fails. | yes | `org` lane (settings) | None | open |
| G16 | An app screen of an owner runs operator functions: package operations, backups, settings, secrets and `requireMfa` (the planned admin API, with a permission for a role). | yes | `org` lane (settings) | None | open |
| G17 | A manager changes the username of a user. Today no operation changes a username. | yes | `org` lane | None | open |
| G18 | JS server code disables a user and ends the sessions of that user, as a Rust package can with `disable`. | yes | `org` lane (a user disables the own account) | None | open |
| G19 | A route gets the client address, with the trusted-proxy rule of the server, for limits and logs. | yes | `forms` lane; `org` lane; `drive` and `boards` lanes (share links) | None | open |
| G20 | A native app uploads a file from disk, with progress and cancel. The body does not go into memory. It replaces the upload task of `expo-file-system`. | yes | Base lane (uploads); `drive`, `mail` and `google-takeout-import` lanes | None | open |
| G21 | A native app prints an HTML document through the print dialog of the system (native module). Today One prints only a PDF file. It replaces `expo-print`. | yes | `text` and `calc` lanes | None | open |
| G22 | A native web view keeps its page and the keyboard focus when it moves to another place on the screen (native module). It replaces the local module `editor-webview`. | yes | Base lane (editor client); `boards`, `books`, `calc`, `calendar`, `mail` and `text` lanes | None | open |
| G23 | `build-native` writes source maps of the native bundle, so an error service can show readable stack traces. `@sentry/react-native` needs them. | yes | Base lane (error reports) | None | open |
| G24 | A native app tells the server that an update failed on the phone, and the server can stop that update. It replaces the failure report of the local module `app-updater`. Not needed for v1: the update part of Ferrobase left it out on purpose, and the Sentry of the app reports start errors. Open it again if a failed update is invisible in practice. | yes | None | None | not needed |
| G25 | A JS package publishes client modules (components, hooks, helpers), and a package that has it as a required peer imports them by name. Today the build refuses this import with `client_cross_package_import` (`README.md:2084` at `9d72e487`), also through a library that the app links in `node_modules`. Workaround today: a real copy of the library in `node_modules` (a `file:` range of pnpm) builds. It is not sufficient for development: the copy is not an editable clone, and `dev` watches nothing under `node_modules` (`README.md:2170`), so an edit does not show in the running app. The fast updates of `ferrobase dev` must work for the published modules. See `docs/v1/workspace.md`. | yes | Base lane; all package lanes (169 import paths of `@tinycld/core`) | `/Users/nas/code/ferrobase-control/prep/package-imports.md` | brief written |
| G26 | `ferrobase test e2e` and the `@ferrobase/playwright` fixture: one test server for each Playwright worker, and one shared build. **Planned** in the Ferrobase master spec, section 11, which also says that the test server prints tokens for seeded users. **Added here, not planned:** a browser session with the refresh cookie, not only a token, for a seeded user; and the same for a new user that the test makes, with no sign-in form. | yes | Base lane (e2e harness); a fixture on `startServer` replaces it until then | None | open |
| G27 | `test-server` gives more control routes: a reset to the seed snapshot, and a read of the captured mail and push. Today a test cannot find the captured mail, because the ready line has no data directory. Planned in the Ferrobase master spec, section 11. | yes | Base lane (password reset, invites); `org` and `reports` lanes; `books` lane | None | open |
| G28 | A download of the `ferrobase` binary and of the matching `@ferrobase/client` for a version or a commit, for Linux and macOS. Today there is no release, and the client package is private. The CI artifacts are gone one day after the run (`retention-days: 1`, `.github/workflows/ci.yml:364` at `9d72e487`), so they are not a source. Until then, a script builds the pinned commit from source and keeps the result in a cache of the user and in the CI cache of each repo (`docs/v1/workspace.md`, "The version pin"). The cost is a long build in each repo after each change of the pin. | yes | Base lane (CI and lane set-up) | None | open |
| G29 | `ferrobase check`: the manifest, schema, rule, migration and type checks in one command, with one JSON result. Planned in the Ferrobase master spec, section 9. Until then a script runs `types`, `package check`, `migrate check`, `tsc` and `build`. | yes | None (a script replaces it) | None | open |
| G30 | `backup.target` takes a Proxmox Backup Server, beside `local` and `s3` (`README.md:3723`). It replaces the module `backup/pbs`. Decided by the owner (2026-12-21): the target is necessary, because the owner's deployments use it. | yes | The switch (phase 4); lane 1g (backup settings) | None | open |
| G31 | An operator interface for a process outside the deployment: it reads the count of sent mail for a time window, sets limits that a superuser of the deployment cannot change (mail for each hour and each day, downloads of share links), and finds and stops the one account behind most delivery failures. It replaces the modules `outboundstats`, `sendercontainment`, `sendquota` and the limit part of `sharequota`. Decided by the owner (2026-12-21): add it as a generic interface. The form waits for the design of the outside process, but the design of the mail package must leave room for it. The interface also has a seam for the domain calls of the mail provider (enrol a domain, read its records, remove it): when the operator configures it, these calls go to the outside process, which holds the account token of the provider, and the deployment holds no account token. It replaces the module `maildomains`. Decided by the owner (2026-12-21): the seam is necessary. | yes | The switch (phase 4); `mail` lane | None | open |
| G32 | A package gives client modules to a named slot, and the app or a peer reads the list of a slot and loads each module lazily, with no package name in its code. Today `ferrobase:packages` gives only routes, `nav`, `settings` and `help` (`README.md:2023` at `9d72e487`). The manifest of today also has search adapters, form host UI, report panels, event sources, notification panels, setup steps and providers. The brief of G5 and G25 names such a list only as a possible addition (`package-imports.md:275`). | yes | Lanes 1b, 1c, 1e, 1f and 1g; the package lanes | None | open |
