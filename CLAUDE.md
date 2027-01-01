# Rules for work on v1

TinyCld is an app of the Ferrobase server framework, with core and a set of feature packages. It runs on web, iOS and Android. This file is for all work on the branch `v1`, in this repo and in each feature clone below `packages/`. Start each session in the root of this repo.

**Not built yet (2026-12-24):** some settings screens of core (the frame is there, and each built screen has a row in `client/internal/components/settings/links/`); the rights of a registry entry (G35). A package's pages are at `/a/<package>`; its public pages are declared with `client.publicRoutes` and are at `/p/<package>`. Each G number is a file in `docs/v1/gaps/` (`G231` is `docs/v1/gaps/G231.md`); `node scripts/gap-index.mjs` prints the table. The rules below describe them as they will be, and an import of `@tinycld/core/...` works only when its file is there. `legacy/` holds the old code and is the list of open work. `docs/v1/README.md` has the lanes that move it.

A lane that changes a rule, a command or a path changes this file in the same PR. A lane that finds a new kind of change writes the recipe in `CONVERSION.md`.

## Where to read more

| Subject | Source |
|---|---|
| The recipe for each kind of conversion. Read it before each task | `CONVERSION.md` |
| Lane directories, the version pin, `scripts/lane.mjs` | `docs/v1/workspace.md` |
| The replacement of each old test helper | `docs/v1/test-harness.md` |
| Which native library works on web, iOS and Android | `docs/v1/native-trial.md` |
| Forms, the UI kit, users and roles, lint, dependency scans | `CONTRIBUTING.md` |
| Ferrobase | The README of `github.com/nathanstitt/ferrobase` at the commit in `ferrobase-version.json`, not at its newest commit. In the lane: `../ferrobase/client/README.md`, the types in `../ferrobase/client/src/`, and `../ferrobase/ferrobase <command> --help` |

`README.md` and the files directly in `docs/` describe the old stack. Do not follow them. The exceptions are `docs/overlays.md`, `docs/keyboard-shortcuts.md`, `docs/automation.md` and `docs/classifier.md`.

## Layout

```
<lane>/
    ferrobase/               # the pinned binary and its client. Do not edit
    tinycld-data/  tinycld-build/   # the data directory of `dev`, the output of the web build: the name of the clone, then `-data` or `-build`
    tinycld/                 # this repo: the Ferrobase app and the pnpm workspace root
        ferrobase-version.json   package.json   global.css
        app/                 # shell routes: a/ (the app), a/(app)/ (the signed-in frame), p/ (public pages)
        packages/core/       # @tinycld/core, a part of this repo
            manifest.ts  schema.ts  seed.ts  migrations/
            schema/<area>.ts         # the collections of one area; schema.ts joins them
            server/internal/<area>/  # hooks, routes, jobs: server/index.ts imports each area. server/<area>/ has only public pure functions, with no `ferrobase:server`
            client/                  # client code: components/ lib/ ui/ file-viewer/ reports/
            shared/                  # pure code for both sides
            */internal/              # in each of the three: only for core and the shell
            exports/<area>.txt       # the public modules of one area
            help/
        packages/<name>/     # one feature: a git clone of its own repo, ignored by git here
            manifest.ts  schema.ts  seed.ts  migrations/  server/
            routes/  settings/  help/  tests/    # routes/ was tinycld/<name>/screens/
            components/  hooks/  lib/  stores/    # client code, from tinycld/<name>/
        tests/e2e/           # specs of core and the shell; harness/ starts the servers
        legacy/              # the old code. No build reads it
```

- The set of features is the set of directories in `packages/`. No file lists them. The app must build and run with core only.
- Commit a feature with `git -C packages/<name> …`. `git status` of this repo does not show its changes.
- **Danger:** `git clean -ffdx` in this repo deletes the feature clones.
- A package name starts with a letter, has only lower-case letters and digits (at most 32 characters), and equals its directory name. The repo `google-takeout-import` is the package `gtakeout`.
- To move old code, use `git mv` from `legacy/core/<path>` to `packages/core/client/<path>`, `server/<path>` or `shared/<path>`, below `internal/` when only core and the shell use it. See [The layout of core](docs/v1/core-layout.md). The rest of a path stays the same in most cases, and `scripts/rewrite-core-imports.mjs` corrects the imports of a feature. These go away: the old database client, its generated types and `lib/server-rows` (use `@ferrobase/client/react` and the `schema.ts` of the package), `lib/stores/auth-store` (use `useAuth`, or `currentSession()` of `client/lib/session` outside a component) and `lib/packages/*` (use `client/lib/packages`). These move: `lib/notifications` to `client/lib/notify/`, `ui/hooks` to `client/lib/labels/`, `lib/editor/editor-focus-state` to `client/lib/shortcuts/`, `file-viewer/upload-file` and `file-viewer/send-form-data` to `client/lib/upload-file`, and the takeout store and its two components to `gtakeout`. Never import from `legacy/`.
- The old server code and migrations are not in `legacy/`. Read them with `git show origin/main:<path>`.

### Imports

- Import core by name, `@tinycld/core/client/...`, `@tinycld/core/server/...` or `@tinycld/core/shared/...`, also from a file of core, with no extension. See [Imports of core](docs/v1/workspace.md#imports-of-core). A spec and an e2e helper cannot import a file that reaches `react-native` or `one`. A unit test can: Vitest gives it React Native Web and the stub of `one` in `tests/unit-setup.ts`. Import the files of your own feature by a relative path. A schema file imports the other schema files of its package by a relative path, also in core: Ferrobase refuses a package name there. To prove import texts, write them in a file, one on each line, and run `node scripts/prove-imports.mjs <file>`. It builds in the shell and in core, which do not read the `exports` map of core. For a feature, that map decides what it may import.
- A client file of a package can import its own files, npm modules and the `schema.ts` of a required peer. It can also import what core and its declared peers export. The build refuses each other file of a package or of the app.
- Server code imports what core and its declared peers export, by name. It cannot import another file of another package. Client code can never import a file of `server/`. Packages meet through collections and registries.

### Generated files

`ferrobase types` writes `server/ferrobase-env.d.ts`, `server/ferrobase-fields.ts` and `server/tsconfig.json` of each package, and `ferrobase-rpc.ts` for a package with `server/rpc.ts`. Never edit or format them. Git ignores the three files in `server/`: the text of the first two depends on the installed peers. A feature repo ignores the same three. Commit `ferrobase-rpc.ts`: its text depends only on the package and its required peers. `ferrobase types` also writes `ferrobase-slots.ts`. The one of core is committed. Git ignores the one in the root, and a feature repo ignores its own. It also writes `tsconfig.ferrobase.json` and `ferrobase-optional.d.ts`, and a feature repo ignores both.

## How a lane works

A lane is one directory for one piece of work: `tinycld-v1-<lane>/`. Each lane has its own clones, data, build and Ferrobase binary, so lanes run in parallel.

1. **Make it.** Use Node 26 (`nvm use 26`): the scripts stop on an older one. In a `tinycld` clone on `v1`: `node scripts/lane.mjs make <lane> contacts` (zero or more repo names). With no such clone on the machine, see [Make a lane](docs/v1/workspace.md#make-a-lane). For a feature that is not ported, `make` stops at its old `package.json` or `manifest.ts`. The clones stay. Write both files again, then run the remaining commands in [What `make` runs](docs/v1/workspace.md#what-make-runs). To add a feature later, run `node scripts/lane.mjs add calendar` in the lane.
2. **Make a branch** from `v1` in each repo that you change. Use the same branch name in all of them: the CI of a feature uses the branch of core with that name.
3. **Develop,** with a test before the code. Run only the checks and specs of your change while you work.
4. **Try it** in the running app, on web and on native:
   `pnpm run dev --port 0 --seed`
   It runs `ferrobase dev` with `--app .` and `--data ../<clone>-data` (`<clone>` is the name of the clone directory, so `../tinycld-data` for a clone named `tinycld`), and refuses to start while the fixture packages of a test run are linked. Port 0 is a free port. Read `url` in the `ready` line. For native, boot a simulator or an emulator of your own and run `node scripts/native-debug.mjs ios --device <udid>` (or `android --device <serial>`). It builds the debug binary, installs it and starts it. Do not run `dev` during that build (G40): it gives no answer for many minutes. Start it after the build, then start the app again. The binary asks for port 8081, so one lane at a time uses `--port 8081 --native ios` (or `android`). Build it again only when a native dependency or the native config changes. On iOS, another lane can use its own port: run `xcrun simctl spawn <udid> defaults write org.tinycld.app RCT_jsLocation localhost:<port>`, then start the app again. Do not use `ferrobase dev device` for this: it changes **each** booted simulator, also those of other lanes. See [Native in parallel lanes](docs/v1/workspace.md#native-in-parallel-lanes). To start again with new data, stop the server and delete `../<clone>-data`.
5. **Check it:** `pnpm run check`, then the e2e specs of the change.
6. **Open a PR to `v1`.** Never commit to `main` or `v1`. Keep the description short. Commits and PRs credit no tool. When the change is in core and in a feature, open and merge the core PR first.
7. **Remove it.** Stop your servers by process id, then run `node scripts/lane.mjs remove <lane>` from a clone outside the lane. It refuses when work can be lost. Read what it names before you use `--discard-ignored`.

### Ferrobase

- `ferrobase-version.json` is the only version pin. To change it, edit the commit, then run `node scripts/get-ferrobase.mjs`, `../ferrobase/ferrobase ota patch --app .` and `pnpm install`, in this order. After a pull that changed the pin, run the first and the last. When the new Ferrobase refuses `../<clone>-data` because an older one made it, delete that directory. Read "Next pin raise" in `FERROBASE-GAPS.md` before you raise the pin. The first build of a commit from source can take more than 30 minutes.
- Change Ferrobase only for a bug, or for a function that is useful to other apps too. All TinyCld code is TypeScript in a package. Server code is TypeScript. When a measured hot path is too slow, the fix is first a generic feature of Ferrobase. Rust beside core (a second package, `core-native`) is the last choice: only for a measured hot path, only for code that is not generic, and only with the owner's approval for each use. `CONVERSION.md`, "Language of the server code", has the reason. When you need a Ferrobase change, add a file to `docs/v1/gaps/` in the form that `FERROBASE-GAPS.md` gives. Do not build a workaround that nobody can find again.

### Dependencies

- The root `package.json` pins each shared library, each native module and each vendor version, all to exact versions. A feature declares only its own pure JavaScript libraries. A second copy of `react` or `@tanstack/db` gives errors such as "Type X is not assignable to type X".
- A native module that a feature needs goes in the root `package.json` and in `nativeModules` of the manifest of the feature.
- Run `pnpm install` only in the root of this repo. After a change of a manifest, `pnpm run` fails until you run it. It never installs by itself.
- `pnpm-lock.yaml` is local state. `pnpm-lock.core.yaml` is the committed lockfile of core with no feature. To change a dependency of core: edit `package.json`, install in a lane with no feature clone, copy `pnpm-lock.yaml` to `pnpm-lock.core.yaml`, and commit `package.json` and `pnpm-lock.core.yaml`. Git ignores `pnpm-lock.yaml`. When `pnpm-lock.core.yaml` changed on `v1`, see [The lockfile of a lane](docs/v1/workspace.md#the-lockfile-of-a-lane).
- A patch of a library is in `patches/` and in `patchedDependencies` of `pnpm-workspace.yaml`. Pin a patched library to one version, because the patch fits only that one.
- Two libraries are forks, pinned to a commit. Never replace the pin with an npm version: this drops our fixes. See [Forked libraries](CONTRIBUTING.md#forked-libraries).
- `vite.config.ts` has no effect on a web build. Only the step that writes the native projects reads it. The settings of the web build are in the keys `ferrobase` and `uniwind` of `package.json`.

## Isolation

This repo names no code outside it that serves more than one organization. This applies to code, text and commits. When a change is necessary only for such code, stop and ask the owner.

## Coupling between packages

- **A feature uses another feature only as a declared peer.** Name it in `peerVersions` of the manifest, and also in `optionalPeers` when the feature must work without it. Import by the npm name (`@tinycld/drive/...`), with `?optional` for an optional peer. For an optional peer, also give its npm name in `peerSources`. With no declared peer, a feature must build, typecheck and run alone. To know if another package is present, read the list at run time with `usePackages()` from `@tinycld/core/client/lib/packages`, which reads `ferrobase:packages`. Never write a list of packages.
- **Core names no package:** no name, npm name, collection or `/api/<name>/` route of a feature in `app/`, `packages/core/`, `tests/` or a config file of the root. A table in core with one row for each package makes a core PR necessary for each package change, and it is wrong on a server without that package. Core declares a registry, each package gives its entries, and core reads them at run time. When no registry fits, add one, and test it with a package that does not exist. For client code, use a client slot ("Client slot" in `CONVERSION.md`). For server code, use the form of "Registry registration" in `CONVERSION.md`. The access to the collections that an entry names waits for G35. Until then, leave that part to the end of the lane. Do not name the package in core.
- `pnpm run check` tests the second rule only when `packages/` has a feature clone. Without one it prints `skipped`, which proves nothing. The CI job `isolation` tests it with the names of all features.
- Never write the address of a package as text. Use `packageHref(name)` for a page of a package, and `useOrgHref()` for a page of the app itself, both from `@tinycld/core/client/lib/org-routes`. The mount of the packages can change. See "Route and link" in `CONVERSION.md`.

## Data in the client

All data of a collection goes through live queries and collection writes. Never add a route or a server function to read or write rows that a rule can protect.

- **Get a collection** with `usePackage('<package>').collection(schema.<name>)` from `@ferrobase/client/react`. The schema is the `schema.ts` of the package. For `users`, use `useUsers()` from `@tinycld/core/client/lib/use-users`, never `ferrobaseSchema.users`. For another built-in collection, use `useFerrobaseCollection({ collection: ferrobaseSchema.<name> })` with no package. In a rule (`exists`), use `ferrobaseTables.users`, which has only the built-in fields. `ferrobaseSchema` and `ferrobaseTables` are from `@ferrobase/client/schema`.
- **Read** with `useLiveQuery` from `@tanstack/react-db`. For rows of the signed-in user, use `useMyLiveQuery` from `@tinycld/core/client/lib/use-my-live-query`, which gives `userId`. Give each live query a `queryKey` with its name and each value that it uses, and no secret: the lint rule `live-query-key` refuses a query with no key. A page outside the sign-in gate (`/p/...`) has no user, so it cannot use these hooks.
- **Write the query in the screen.** Make a shared hook only when three or more screens need the same query.
- **One query for related data.** Never join the results of two `useLiveQuery` calls with a `Map`. Use `materialize()` of `@tanstack/react-db` in the `select`:
  ```ts
  const { data } = useLiveQuery({
      queryKey: ['cards-with-author'],
      query: query =>
          query.from({ card: cards }).select(({ card }) => ({
              ...card,
              author: materialize(
                  query.from({ u: users }).where(({ u }) => eq(u.id, card.author)).findOne()
              ),
          })),
  })
  ```
  A related row that is missing, or that the user may not read, gives `undefined` and does not remove the parent.
- **Use a `left` join only to filter or sort by the related row. Never use an `inner` join.** The smaller store loads first and with no filter, and a row that a new membership makes readable can stay missing until a reload.
- **Limit each query on a table that grows:** `where`, or `orderBy` with `limit`. The server refuses a subscription of more than 10,000 rows, so an open query works in a test and fails for a customer.
- Return `null` from the query function when an id or an `inArray` list is empty.
- **Render one row by its id** with `useRecord(collection, id)` from `@tinycld/core/client/lib/use-record`. A row stays in the store only while a live query holds it. Use `collection.get(id)` only in an event handler or a mutation, never in a render. An update of a row that no live query holds finds no row.
- **Derive row types from the query** (`type Row = NonNullable<typeof data>[number]`). A type that you write by hand still compiles when the row changes, and the screen then shows a fallback with no error.
- **Write** with `useMutation` from `@tinycld/core/client/lib/mutations`, not from `@tanstack/react-query`. The client makes each id, with `newId()` from `@ferrobase/client`:
  ```ts
  const create = useMutation({
      mutationFn: function* (values: Values) {
          yield contacts.insert({ id: newId(), ...values })
      },
      onSuccess: close,
      onError: handleMutationErrorsWithForm({ setError, getValues }),
  })
  ```
  Each `yield` is one request, and an array sends its requests in parallel. When a later one fails, the earlier ones stay saved.
- When a partial result is a defect (a document and its lines), put the writes in `atomic(() => { … })` from the same module: all are saved, or none. The function is synchronous. Give the result back from `mutationFn`, or wait with `await atomic(…).when('settled')`.
- A failed mutation with no `onError` shows a toast and goes to the log. Write an empty `onError` only with a comment that says why the failure does not matter.
- Call a function of `rpc.define` with `useFerrobase().connection.call('<package>.<name>', args)`. It is never sent again: after `unknown_outcome`, you do not know if it ran. To call a route of a package, use `useServerFetch()` from `@tinycld/core/client/lib/data-context`, or `currentDb()?.fetch` of `@tinycld/core/client/lib/data` outside a component. An error status does not reject: read `response.ok`. For a file, use `useFiles()` from `@tinycld/core/client/lib/use-files`. Lint refuses the global `fetch` in client code.

## Schema and rules

- **The rules in `schema.ts` are the access control.** A missing rule denies. An update or a delete also needs a `read` rule that lets the user read the row.
- A comparison with a null field is unknown, and unknown denies. Test for null with `isNull(x)`.
- Write the roles that a rule allows, `inList(user.role, ['owner', 'admin', 'member'])`, not the roles that it refuses.
- `settings` of core holds the values of the organization. Each role but `guest` reads them, only an owner or an admin writes them, and no client deletes one. A value that a member saves goes in `user_preferences` (`useUserPreference`). Do not put a secret in `settings`: each member reads it. Declare it in `secrets` of `manifest.ts`, and read it with `secrets` from `ferrobase:server`.
- A name of a collection or a field cannot be a SQLite keyword, such as `key`, `order` or `end`. The names to use are in `CONVERSION.md`.
- `fieldRules` protects one field. When its `read` rule uses another field, that field needs its own `write` rule: without one, a user sets `owner` to their own id and reads the secret. Add a field to `users` in the `extendUsers` of `packages/core/schema/users.ts` (`users.ts` in the root of this repo only exports it), and make the migration with `--package app`. Each such field has a `read` rule, and no client can write it without a `write` rule.
- A relation field that a back-relation or an include reads by must be the first field of an index. Ferrobase makes no index for a relation.
- After a change of a field or a collection, generate the migration, read its SQL, and write the types:
  ```sh
  ../ferrobase/ferrobase migrate generate --app . --package <package> --name <what>
  ../ferrobase/ferrobase types --app .
  ```
  A change of only a rule needs no migration.
- Until a version with a migration is released, you can edit the migration, and you must then delete `../<clone>-data`. A released migration never changes, because an installed server has already applied it: add a new one. When two lanes make the same number, the second one that merges generates its file again.

## Server code

Server code is TypeScript in `packages/<package>/server/`. It uses `ferrobase:server`.

- **Use the smallest tool:** a rule in the schema, then a hook on the write, then `rpc.define`, then a route. Use a route for a caller that is not our client, a public page, a streamed body, a file answer, or an answer larger than 1 MiB.
- **`ctx.db` before `ctx.admin.db`.** In a route and a function, `ctx.db` follows the rules of the caller. `ctx.admin.db` follows none. Each use of `ctx.admin.db` has a comment that says why the rules cannot apply and what protects the data instead. A public route has no user, so it has only `ctx.admin.db`: its answer names each field and never copies a row.
- The `db` that you import from `ferrobase:server` works in a job and in an `after` hook, with full authority. In a `guard`, a `before` hook, a `beforeCommit` hook, a route, a function, a channel rule and a listener it throws `unavailable_here`: use the `db` of the context. In a `before` or `beforeCommit` hook that `db` has full authority. In a `guard` it only reads, as the user. In a job or an `after` hook that acts for a user, use `db.as(user)`.
- **Never copy a rule into code.** Ask with `can` or `authorize`. A copy becomes wrong when the rule changes.
- **Never build SQL text from a variable.** Bind each value: `` db.sql`… WHERE id = ${id}` ``.
- **Write with the record calls** (`create`, `update`, `delete`), because they validate and run the hooks. A raw SQL write does neither. It is only for rows that are copied or computed from validated rows, with a comment that says what it skips and why this is safe. Speed is not a reason.
- A function checks its own arguments with zod. TypeScript does not check what a client sends.
- Refuse with `reject(code, message, { field })`, and the form shows the message at the field. A refusal of the server keeps its own code (`rule_denied`, `invalid_row`). Any other error that you throw reaches the client as `server_error` with no detail.
- A job can run two times. Make each job safe to repeat.
- A `before` hook, a `beforeCommit` hook and a transaction hold the only writer of the database. Do slow work in an `after` hook or a job.
- Do not keep state in a variable of a module. An `after` hook, a job, a route and a function start with an empty module each time.
- Log with `log` from `ferrobase:server`: `log.warn('boards.flush', 'refused a card of another board', { cardId })`. The server adds the package and the request.

## Checks and tests

```sh
pnpm run check                      # all steps: types, manifests, migrations, tsc, Biome, unit tests, build, imports of the features, spec list
pnpm run check --package mail       # the steps of a feature only for packages/mail: tsc, Biome, unit tests, the package checks, the files of the feature, the spec list
FERROBASE_BIN="$PWD/../ferrobase/ferrobase" pnpm exec vitest run <file>    # one unit test
pnpm run e2e tests/e2e/smoke.spec.ts packages/mail/tests/inbox.spec.ts
pnpm run e2e <files…> -- -g "title" # more Playwright arguments
pnpm run e2e --skip-build <files…>  # only when no source file changed since the last build
```

- `check` and `e2e` write to the same `../<clone>-build`. Do not run them at the same time in one clone. Two clones or worktrees below one directory share no output directory (`scripts/out-dirs.mjs`).
- **One run at a time in a clone.** `check`, `e2e`, `native-debug`, `prove-imports` and `lane.mjs add` hold the clone lock (`scripts/clone-lock.mjs`), and a second one stops with the name of the holder. `pnpm run dev` cannot start during such a run, and `check` and an `e2e` run with specs of core refuse while it runs. A direct Vitest or Playwright run, and a `ferrobase build` by hand, take no lock, so do not start one while a locked run is at work in the same clone.
- **Never test core with a real feature.** A spec uses the fixture packages of `tests/fixtures/packages/`, or no package (`tests/e2e/core-alone/`). A server test makes a copy of the app with `makeFixtureApp` or `makeScratchApp`. `e2e` and `check` link the fixtures and remove them, and `pnpm run dev` refuses to start while a link is there.
- Give all spec files to one `e2e` command, because each command makes a build.
- **When a check or a test fails, find the root cause and correct it there.** Do not ask if it is your fault, if it failed before, or if `v1` fails too: the answer does not change the work. Never get to green with a second run, a longer timeout, a serial run, a skip, a revert or a merge around it. A warning is a failure. When the correction is out of scope, stop and say so.
- **Test UI behavior with e2e, not with unit tests.** Unit tests are for server code, for scripts, and for logic whose cases e2e cannot reach cheaply (order, merge, time). Do not mock our own components or functions.
- Vitest runs only `packages/*/server/**/*.test.ts`, `packages/*/lib/**/*.test.ts`, `packages/*/shared/**/*.test.ts`, and in core each `*.test.ts` of `client/`: a test is beside its module. A `.test.ts` file in another place does not run, and a `.test.tsx` file runs in no place: `pnpm run check` fails and names it. Tests of `scripts/` are `*.test.mjs`. A server test starts a real server with `startServer` of `@ferrobase/client/testing`.

### e2e

- Read "e2e helper" in `CONVERSION.md` before you write a spec. It has each helper with an example.
- Import `test`, `expect` and the helpers from `@tinycld/core/e2e-helpers` in a feature, and from `tests/e2e/harness/test.ts` and `tests/e2e/helpers.ts` in core. Never import `test` from `@playwright/test`: only the harness knows the address of the server. A test that needs a user of its own calls the fixture `newMember`. Do not make a worker fixture of your own: Ferrobase will supply it (G26).
- **Each worker has one server and one database.** The specs of a worker share them. A spec that changes shared state starts its own server with `startSecondServer()`.
- **Fixtures come from seeds.** A row that the UI cannot make goes in the `seed.ts` of its package, in the environment `test`. For rows that other specs must not see, use an environment `test-<word>`, with `test.use({ seedEnv: 'test-<word>' })` at the top of the file: the seed of core refuses other names. Most seeded dates are relative to the clock of the seed. See "Seed dates" in `CONVERSION.md`. A spec writes no rows around the UI.
- **No `page.goto()` for navigation in the app.** It loads the app again and stops the requests that run. Use it for the first load, or when the reload is the subject. Then use the helpers (`login`, `navigateToPackage`, `clickSidebarItem`).
- **Wait for what the screen shows, never for the URL.** The URL changes before the screen is there.
- **Test the phone layout.** Below the mobile breakpoint the app renders other components (`MobileTabBar`, `MobileDrawer`, cards, sheets). When a flow uses them, run it also at `PHONE` of `tests/e2e/helpers.ts` (390 × 844). The helpers work at both sizes. A phone run of the same code is a duplicate.

## Code style

- **All features work on web and on native.** Before you make one for only one platform, tell the owner the disadvantages and get approval.
- **Keep JSX small.** No nested ternaries, no `.map()` and no calculations in the return. Put state and logic in a hook (`useFeatureName`) or a helper above it. Split large parts.
- A large block that can be hidden gets an `isVisible` prop and returns `null`, in place of `{condition && <Block />}`.
- Comments say why, not what.
- Let TypeScript infer types. Never use `any` or `biome-ignore`: correct the cause. See [Lint and format](CONTRIBUTING.md#lint-and-format).
- A new ignored or generated directory needs a line in `.gitignore` **and** in `biome.json`, because Biome does not read `.gitignore`.
- File names: components `CustomerList.tsx`, hook files `use-thing` (kebab-case), other modules in kebab-case.
- **Light and dark mode:** no raw hex colors. Use tokens (`className="text-foreground bg-background"`), or `useThemeColor('foreground')` where a prop needs a color value.
- **A table never scrolls sideways,** at any width. Lower the minimum widths of the columns, or change to cards when the table does not fit.
- Lint plugins in `biome-plugins/` refuse what web runs do not show, and rules of these documents. See [Lint and format](CONTRIBUTING.md#lint-and-format).

### State

Avoid `useState` and `useEffect`. There is nearly always a better tool:

| Need | Use |
|---|---|
| Form fields | `useForm` with zod |
| Server data | `useLiveQuery`, `useMyLiveQuery` |
| Writes | `useMutation` from `@tinycld/core/client/lib/mutations` |
| Derived values | `select` in the live query, or a calculation in the render |
| A reaction to a prop or a state | A calculation in the render, not `useEffect` with `setState` |
| Shared UI state (sidebar, dialog target, popover) | A Zustand store |
| State of the address | The route parameters |

`useState` is for local UI state that no other component needs, such as an open accordion.

**Zustand:** import `create`, `persist` and `asyncStorage` from `@tinycld/core/client/lib/store`. Stores are in `packages/core/client/lib/stores/`, in `packages/core/client/internal/lib/stores/` when only core and the shell use them, or in `stores/` of the feature. Read one field with a selector: `useMyStore(s => s.field)`. Save only some fields with `partialize`. Keep server data and mutations out of a store. A store that holds the content of a record (a draft, a dialog target, a search text) calls `resetOnUserChange` of `@tinycld/core/client/lib/store-reset`, so that the next user does not see it. Do not use React Context for new shared UI state.

### Forms

**Validate each form with a zod schema**, given to `useForm` with `zodResolver`, both from `@tinycld/core/client/ui/form`. This applies to each input that takes user data, also a dialog with one field. These are banned: an error text in `useState`, a check in a submit handler or `onChangeText`, a `canSubmit` made from field values, `rules` on a `Controller`, and `setError` for a client rule. Rules over two fields use `.refine()`. Server errors go through `handleMutationErrorsWithForm`. Exception: a quick-add or rename input where an empty value cancels. See [Forms](CONTRIBUTING.md#forms).

Before you make a component, look in the kit. See [UI kit](CONTRIBUTING.md#ui-kit). A component that other packages can use goes in core.

### Client log

Use `log` from `@tinycld/core/client/lib/logger`, never `console`. The first argument is a short fixed name with dots, because the error reports group on it: `log.error('mail.send', err, { messageId })`. `log.error` takes the error itself, so the report has the stack. Each call is a breadcrumb of the later reports, and `log.warn` and `log.error` are also reports. The scrub (`packages/core/client/internal/lib/sentry-scrub.ts`) removes tokens and private fields, but do not rely on it: give ids, not contents.

Each route file exports the error boundary, and `pnpm run check` fails without it: `export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'`. Only `app/_layout.tsx` has none: One ignores it there, and `RootErrorBoundary` does its work.

## In-app help

**A feature is not done until a user can find out in the app how to use it.** When you add or change one, write its topic in the same PR.

- A topic is `help/<id>.md` in the package. Its front matter has `title` and `summary`, and can have `tags` and `order`. Write tasks ("To share a file, …"), not a description of the code.
- Link a topic with `[label](help://<package>:<id>)`. Open one with `openHelp('<package>:<id>')`, or put `<HelpIcon topic="<package>:<id>" />` beside a control.
- Write shortcuts with the Mac glyphs `⌘` `⇧` `⌥`. The viewer changes them for other systems, but not in a code span.
- Never write an example host name: a reader copies it, and it cannot connect. Write `{{server-host}}`.
- An image is in `help/images/`. Its dark version is `<name>.dark.png`.
- Do not change the public website for work on `v1`. It changes at the switch.
