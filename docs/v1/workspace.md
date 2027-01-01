# Workspace assembly on Ferrobase

This document decides how a developer, a lane and a CI job put core and a set of feature repos into one Ferrobase app on disk.

- **Ferrobase commit of the proof:** `9d72e487`, the first pin. `README.md:<line>` below is the Ferrobase README at that commit. The pin of today is in `ferrobase-version.json`.
- **Binary of the proof:** a debug binary of version `0.0.1` that another lane built, so its commit can differ from `9d72e487`. The scripts of this repo now use the build of the pin (see "The version pin").
- **Date of the proof:** 2026-12-21, macOS, pnpm 12.9.1. The first runs used Node 24.11.1. The lane sequence (row 8 of "Evidence") then ran again with Node 26.14.0.
- **Node for a lane:** 26 or later. `@ferrobase/client` and the `package.json` of `tinycld` both have `"node": ">=26"`. `.node-version` and `.nvmrc` of `tinycld` have 26.14.0. The scripts stop on an older Node.

## Decision

1. **The app is the workspace.** The `tinycld` repo is the Ferrobase app and the pnpm workspace root. There is no generated root above it.
2. **A feature repo is a git clone in `packages/<name>/` of the app.** Core is `packages/core/`, in the `tinycld` repo itself. The set of packages is the set of directories in `packages/`. No file lists the features.
3. **Git ignores the feature clones.** `.gitignore` of the `tinycld` repo has `/packages/*` and `!/packages/core/`. Each clone keeps its own `.git`, branch and remote. The class scan of the builds also skips what git ignores, so `.ignore` has `!/packages/*`: the scan reads that file, and git does not. Without it, the classes of a feature are absent on web and on native. The scan then also reads `tests/` and `help/` of each feature clone, which can add classes that no screen uses. Try `@source not "./packages/*/tests"` in `global.css` in the first lane with a clone. It is not tested.
4. **One install.** `pnpm-workspace.yaml` of the app has `packages: ["packages/*"]` and `nodeLinker: hoisted`. A feature declares its own pure JS libraries in its `package.json`. Native modules and the shared stack are in the `package.json` of the app. `pnpm-lock.yaml` is local state and git ignores it, because it changes with the set of clones. The `tinycld` repo commits `pnpm-lock.core.yaml`, the lockfile of the install with no feature clone. Each install starts from a copy of it: core CI then runs `pnpm install --frozen-lockfile`, and a lane or the CI of a feature runs a normal install, which keeps the locked versions and adds those of the feature. A lane keeps a `pnpm-lock.yaml` that it has. Reason: with no lockfile, two runs of one commit can install different trees. This gave two copies of `@react-navigation/core` in the base lane.
5. **The generated type files are not committed.** `server/ferrobase-env.d.ts` and `server/ferrobase-fields.ts` hold the fields of the peers. After a change of a core schema, the build refuses the old text. Each assembly and each CI job runs `ferrobase types --app .` after the install.
6. **The Ferrobase version pin is one file: `ferrobase-version.json`, in the root of the `tinycld` repo.** It holds one full commit id. No feature repo has a pin. A feature gives only a range, in `peerVersions.ferrobase` of its manifest.
7. **The binary and its client are beside the app,** in `<lane>/ferrobase/`. They come from the same commit. The app has `"@ferrobase/client": "link:../ferrobase/client"`.
8. **`@tinycld/bootstrap` is not used on `v1`.** A script in the `tinycld` repo replaces it.

**A feature uses the UI of core by its name,** since the pin `2e5c2431` (G25): see "Imports between packages" in `CONVERSION.md`.

### The directory of a lane

```
<parent>/tinycld-v1-<lane>/
    ferrobase/
        ferrobase            # the binary of the pinned commit
        client/              # @ferrobase/client of the same commit
    tinycld/                 # clone of the tinycld repo: the Ferrobase app
        ferrobase-version.json
        package.json  pnpm-workspace.yaml  app/
        packages/
            core/            # part of the tinycld repo
            mail/            # clone of the mail repo, ignored by git here
        .ferrobase/          # seed snapshots of this directory, ignored by git
    tinycld-data/            # the data directory of `pnpm run dev`
    tinycld-build/           # the web build of `check` and `e2e`
```

#### Two worktrees below one directory

A clone or a git worktree can stand beside another one. Each directory that the scripts write beside a clone starts with the name of the clone, so the two share none of them: `<name>-build`, `<name>-build-maps`, `<name>-build-alone`, `<name>-build-alone-maps`, `<name>-data` and `<name>-native-logs`. `scripts/out-dirs.mjs` is the one place that makes these paths. The clone lock is inside each clone. They do share `../ferrobase`: it has the binary and the client of one pin, so both must have the same `ferrobase-version.json`, and do not run `scripts/get-ferrobase.mjs` for another pin while the other one works. They also share port 8081 of a native debug binary. A command that you write by hand can use any path: give it a directory of its own clone.

### Make a lane

**pnpm and corepack.** `packageManager` in `package.json` names the version of pnpm, and corepack gets it. This needs corepack 0.34.5 or later. Node 24 can have an older one, and Node 26 has none. Install the current one:

```sh
npm install -g corepack@latest && corepack enable
```

An older one stops with `Cannot find module '…/corepack/v1/pnpm/12.10.1/bin/pnpm.cjs'`, and leaves a cache that also stops the new one. Then delete the directory `12.10.1` that the message names. (Date of the check: 2026-12-22, macOS, Node 26.14.0, each version with an empty cache: 0.34.0, 0.34.2, 0.34.3 and 0.34.4 failed; 0.34.5, 0.34.6, 0.34.7, 0.35.0, 0.36.0 and 0.37.0 worked.)

Run these commands in the `tinycld` clone of a lane, or in another clone of `tinycld` on `v1`:

```sh
node scripts/lane.mjs make <lane> mail drive   # zero or more repo names
node scripts/lane.mjs add calendar             # one more feature in the lane of this clone
```

**The first lane on a machine.** With no clone on `v1`, make one by hand. Its directory must have the form of a lane:

```sh
git clone -b v1 git@github.com:tinycld/tinycld.git <parent>/tinycld-v1-<lane>/tinycld
cd <parent>/tinycld-v1-<lane>/tinycld
```

Then run the commands of "What `make` runs" to use this clone as a lane, or run `node scripts/lane.mjs make` in it for the next lane.

`make` puts `tinycld-v1-<lane>/` beside the directory that holds the clone which runs it. It stops if that directory exists, and if the name of the directory above the clone does not start with `tinycld-v1-`. It does these steps:

1. Make the lane directory and the file `.lane`, which holds the lane name.
2. `git clone -b v1` of `tinycld`, then of each feature into `packages/<name>`. `google-takeout-import` goes into `packages/gtakeout`.
3. Run the commands of "What `make` runs" in the new `tinycld` clone.

#### What `make` runs

CI runs the same commands (see "The CI of a feature repo").

```sh
node scripts/get-ferrobase.mjs   # see "The version pin"
[ -f pnpm-lock.yaml ] || cp pnpm-lock.core.yaml pnpm-lock.yaml   # decision 4
pnpm install
../ferrobase/ferrobase types --app .
../ferrobase/ferrobase package check --app .
../ferrobase/ferrobase migrate check --app .
pnpm exec tsc --noEmit
../ferrobase/ferrobase build --app . --out ../tinycld-build
```

The first command that fails stops the script. The lane directory stays, and the message gives the `remove` command. Remove the lane, or correct the cause and run the remaining commands.

`add` clones the feature, then runs the first five commands of the list. If a command fails, run the same `add` again: it keeps the clone.

The command sequence was run by hand with the Ferrobase example app in place of `tinycld`, and its `notes` package in place of `mail`. The two were local git repos with a `v1` branch. Exit 0 for each command, and `git status` was empty in both clones. The script was not run with the real repos: its tests use local git repos, and they do not run the install, the pin or Ferrobase.

A lane that needs a peer of its feature clones that peer too. `ferrobase package check` gives `peer_missing` for a peer that is absent.

#### The lockfile of a lane

- **To change a dependency of core,** use a lane with no feature clone: edit `package.json`, run `pnpm install`, copy `pnpm-lock.yaml` to `pnpm-lock.core.yaml`, and commit `package.json` and `pnpm-lock.core.yaml`.
- **After `pnpm-lock.core.yaml` changes on `v1`,** a lane with a feature clone does not get the new versions by itself, because it keeps its `pnpm-lock.yaml`. After the merge or the pull, run:

```sh
cp pnpm-lock.core.yaml pnpm-lock.yaml
pnpm install
```

- `pnpm run check` compares `pnpm-lock.core.yaml` with the manifests only in a clone with no feature. With a feature it prints `skipped`.
- `scripts/native-debug.mjs` needs a `pnpm-lock.yaml` that is current for the manifests of the lane. It can differ from `pnpm-lock.core.yaml`.
- A feature does not name in `dependencies` or `devDependencies` a library that the root `package.json` pins (`scripts/feature-files.mjs`). With `nodeLinker: hoisted`, it finds the copy of the root.

### Work in a lane

| Task | Command (in `$L/tinycld`) |
|---|---|
| Dev server | `pnpm run dev --port 0 --seed`: `ferrobase dev` with `--app . --data ../tinycld-data` (the name of the clone, then `-data`), and its process id in `.ferrobase/dev.pid`, which the e2e run reads. It cannot start during a `check` or an e2e run of the same clone (the clone lock: `test-harness.md`, "Stub packages") |
| Test server | `../ferrobase/ferrobase test-server --app . --prebuilt ../tinycld-build` |
| Server tests | `FERROBASE_BIN="$PWD/../ferrobase/ferrobase" pnpm exec vitest run` |
| Commit in a feature | `git -C packages/mail commit ...` |

A change that spans core and a feature uses the same branch name in both repos, as today.

### Remove a lane

Stop the servers of the lane first, by process id. The script does not look for them.

```sh
node scripts/lane.mjs remove <lane>
```

Run it from a clone outside that lane. The script refuses the lane that it runs from.

`remove` deletes the lane directory only if all of these are true:

- The directory is not a link, its name is `tinycld-v1-<lane>`, and its file `.lane` holds `<lane>`.
- No clone has a changed or new file, a commit that is not on a remote (from a branch, a tag, another ref or a detached HEAD), a stash, a linked worktree, or a file marked `assume-unchanged` or `skip-worktree`. A clone is each directory with a `.git`, at any depth of the lane. The script does not search `node_modules` or the Ferrobase build.
- Each entry of `packages/` except `core` is a git clone.
- Git can read each clone.
- No clone has ignored work: a file below `.superpowers/` or `docs/superpowers/`, or an `.env*` file, that git ignores.

If one is not true, the script names it, keeps the directory and stops with exit 1. The flag `--discard-ignored` overrides only the last condition:

```sh
node scripts/lane.mjs remove <lane> --discard-ignored
```

The script deletes all other ignored files, and the other files at the top of the lane. For a `worktree` line, remove the worktree with `git worktree remove`, or with `git worktree prune` if its directory is gone.

A lane that was made by hand has no `.lane`. Write the file, with no newline, then run `remove`. All the checks then run:

```sh
printf '%s' <lane> > <parent>/tinycld-v1-<lane>/.lane
```

`<parent>` is the directory that holds the lane directory.

**Danger:** `git clean -ffdx` in the app removes the feature clones. `git clean -fdx` does not remove them (it says `Would skip repository packages/notes`).

### More than one lane at a time

| Resource | Rule | Evidence |
|---|---|---|
| Port of `dev` | Use `--port 0` and read `url` of the `ready` line. Two servers on one port: the second one stops. | Two `dev` servers from two directories ran together on free ports. With one port: `cannot listen on 127.0.0.1:18080: Address already in use` |
| Port of `test-server` | Always a free port. No setting is necessary. | Five servers ran together, three from one directory and two from another |
| Data directory | One for each lane: `$L/tinycld-data`. `test-server` makes its own temporary directory and removes it. | Two servers on one directory: `data_dir_locked` |
| Seed snapshots | In `.ferrobase/cache/seed` of the app (`README.md:1556`), so each lane has its own. | 720 KB in the proof |
| React Compiler cache | In the data directory, so each lane has its own. | `dev --help` |
| Control socket | No clash. The name comes from the data directory (`README.md:54`). | Not run apart |
| pnpm store | Shared by all lanes. pnpm makes this safe. | 683 packages in 6.5 s from the store, 0 downloads |
| Ferrobase binary | A lane uses its own copy of the pinned binary, so another lane cannot replace it. The copy comes from the cache of the user, which is built one time for each commit (see "The version pin"). | - |
| Native debug app | The debug app asks for port 8081 (`README.md:219`), so one lane at a time can use the default. On iOS, each other lane gives its own port to its own simulator (see "Native in parallel lanes"). | `scripts/native-debug.mjs` built, installed and started the app on both platforms (`native-trial.md`). Another port ran on iOS. Two lanes at the same time were not tested |

### Native in parallel lanes

With more than one running device, name the device of the lane: `node scripts/native-debug.mjs ios --device <udid>`, or `android --device <serial>`.

Then point the iOS simulator of the lane at the port of its `dev` server, and start the app again:

```sh
xcrun simctl spawn <udid> defaults write org.tinycld.app RCT_jsLocation localhost:<port>
```

- This is the command that `ferrobase dev device` runs (`README.md:230`), but for one simulator. React Native reads the key at each start of the app (`RCTBundleURLProvider.mm`). On 2026-12-23 it ran in a lane, with port 18471: the app loaded the bundle of that server.
- **Danger:** `ferrobase dev device --port <port> --ios-bundle-id org.tinycld.app` writes the address to **each** booted simulator, also to those of other lanes. It has no option for one device.
- On Android, only the lane with port 8081 can run the app. The README of Ferrobase gives no other way than a binary that is built for the port.

### The version pin

`ferrobase-version.json`:

```json
{ "commit": "a30a320c8f76a16ad12802213cc75abeccf52599" }
```

**At this pin, a data directory of an older pin does not start.** The start stops with `storage error: the table _sessions has an older shape (no high_generation); start with a new data directory`. There is no upgrade path. After the merge or the pull that brings this pin, stop the servers of the clone and delete its data directory, `../<clone>-data` (`../tinycld-data` for a clone with the name `tinycld`). Then make it again with `pnpm run dev --port 0 --seed`. The test servers need no step: each one makes its own directory.

**Do the same after the merge that adds `real_created` to `classifications`.** That field is in the migration `0006_automation.sql`, which was changed in place because no version has it yet. With a database that already has the old form of this migration, the start stops with the code `changed_checksum`.

- A lane that needs a newer Ferrobase changes this file in a PR of the `tinycld` repo.
- After a change of the pin, run `node scripts/get-ferrobase.mjs`, then `../ferrobase/ferrobase ota patch --app .`, then `pnpm install`. The second command writes the patch of One in `patches/`. After a new version of One, run the last two. `pnpm run check` fails when the installed One does not have the patch.
- **`openPage` and `isPageOnItsWay()` stay in the app, and not in a patch of One.** On web, One 2.24.0 waits for the files of a page and then moves the user, also one who chose another page in that time. `openPage` loads the files first, and only the newest choice of the user goes on (`packages/core/client/internal/lib/page-moves.ts`).
  - A correction in `patches/one@2.24.0.patch` would go away with no message: `ferrobase ota patch` writes over that file. The gain is small, and the app would probably need a new native binary.
  - After an upgrade of One, only the wait for the newest press can go away. Version 3.22.0 has the correction: this is from its source, and nobody ran it. The code that moves the focus still must know that a page is on its way. No upgrade is planned.
- Ferrobase has no upgrade path for its data directory. After a change of the pin, a start can stop with the text `this data directory was made by an older Ferrobase`. Then delete `$L/tinycld-data` and start again. The change from `9d72e487` to `4f345674` does this: the built-in schema got the name `ferrobase`. The changes from `4f345674` to `9ac16922` and from `9ac16922` to `27adc964` do not: the new binary opened the old directory of a test server. The change from `27adc964` to `b2088dee` does not either, but start `ferrobase dev` or `serve` one time first: it does the migration of the built-in schema. Before that, `ferrobase seed` alone stops with `seed_migrations_pending`, and the message names the command. **The change from `b2088dee` to `2e5c2431` does this:** the table `_auth_events` has new columns, and a start stops with `storage`. Delete `$L/tinycld-data`, and make it again with `ferrobase dev --seed`. The change from `2e5c2431` to `6fcd7676` brings no migration of the built-in schema.
- After a change of the pin that brings React Native 0.89, check an underline on Android. Make a temporary route with an underlined text and a state that changes after the first render. The line must stay after the change. Then correct "Underlined text on Android" in `native-trial.md` and delete the route.
- `ferrobase seed` needs the public URL. Set `FERROBASE_HTTP_PUBLIC_URL=http://127.0.0.1:<port>` for the command: it has no flag for it.
- `scripts/get-ferrobase.mjs` reads the pin and fills `<lane>/ferrobase/` from a cache of the user, `~/.cache/tinycld-ferrobase/<commit>/`. When the cache does not have the commit, the script fills the cache first. CI uses the same script.
- `check`, `e2e` and `native-debug.mjs` stop when `<lane>/ferrobase/` does not hold the build of the pin, for example after a pull that changed the pin.
- `FERROBASE_REPO` gives the script another source to clone, for example a local clone of the Ferrobase repository: `FERROBASE_REPO=<path> node scripts/get-ferrobase.mjs`. It saves the download. The source must have the commit of the pin.
- **Ferrobase has no download for a commit** (gap G28). The repo has no release, and `@ferrobase/client` is private (`client/package.json`). The CI artifact `ferrobase-<os>` is not a source: it has `retention-days: 1` (`.github/workflows/ci.yml:364`), so it is gone one day after the run, for Linux and for macOS.
- **Until G28 closes, the script builds from source at the pinned commit:**

```sh
git clone https://github.com/nathanstitt/ferrobase "$SRC"
cd "$SRC" && git checkout --detach "$COMMIT"
tools/build-hermesc.sh                  # always: the cache key is only the commit, so one entry serves web and native
FERROBASE_REQUIRE_HERMESC=1 cargo build --release --locked -p ferrobase   # stops when the Hermes compiler is missing
# Then copy target/release/ferrobase and client/ to ~/.cache/tinycld-ferrobase/<commit>/
```

| Topic | Fact |
|---|---|
| Toolchain | `rustup`. It installs the pinned Rust 1.100.1 (`rust-toolchain.toml`). The Hermes compiler also needs git, CMake, Ninja and a C++ compiler (`README.md:724`) |
| Time | Three CI runs of Ferrobase, job `release`: 20 to 28 minutes on Linux x64, 12 to 20 on Linux arm64, 26 to 37 on macOS. These runs had no Rust cache, so the times are for a cold build. That step builds two binaries; the product binary alone took about 7 to 22 minutes. The runs are at older commits, so this is only a guide. The Hermes compiler is 3 to 7 minutes more |
| Developer machine | One build for each new pin. All lanes share the cache of the user |
| CI | A job `ferrobase` runs the script, and `actions/cache` keeps the result with the key `ferrobase-<os>-<arch>-<commit>-<hash of the script>`, so a change of the script also makes a new build. The other jobs need this job and restore that key. Give the job its own time limit of 60 minutes, as Ferrobase does |

The cost in CI is more than one build for each pin:

- GitHub keeps a cache for one repo. A feature repo cannot read the cache of `tinycld`, so it builds Ferrobase itself (20 to 50 minutes).
- A cache that a run of a PR saves is visible only to that PR. A cache that a run on `v1` saves is visible to each PR to `v1` of the same repo.
- So in a feature repo, after a change of the pin, **each** PR builds until one PR merges to its `v1`, or until a person runs the workflow on `v1`. A later run of the same PR finds the cache of that PR.
- GitHub removes a cache that no job used for 7 days. Then the same is true again.
- Both workflows run on a push to `v1`, and have `workflow_dispatch`, so that a person can fill the cache on `v1`. GitHub documents that a workflow with this trigger must be on the default branch, so a run by hand may not be possible before the switch. Not verified.

This is slow, but it does not fail. G28 removes the cost. It is not a blocker.

### The CI of a feature repo

The checkout is the reverse of today: the app first, then the feature in its place.

1. Find the ref of core: the head branch of the PR, else its base branch, else `v1`. Never `main`: it is the old stack, and a PR from a fork can have a branch with that name. The fallback of today is the default branch. That is `main`, which is wrong for `v1`.
2. Check out `tinycld/tinycld` at that ref into `ws/tinycld`.
3. Check out the feature repo into `ws/tinycld/packages/<name>`.
4. Run `scripts/get-ferrobase.mjs`. The pin comes from the core that step 2 found, so core and the feature always use one Ferrobase.
5. Run the commands of "What `make` runs" from the copy of the lockfile, then the tests. CI runs `pnpm install --no-frozen-lockfile`, because pnpm freezes the lockfile by default in CI.

```sh
core_ref=v1
for ref in "${GITHUB_HEAD_REF:-}" "${GITHUB_BASE_REF:-}"; do
    if [ -z "$ref" ] || [ "$ref" = main ]; then continue; fi
    # A failed read stops the job: the next name would be the wrong core
    found=$(git ls-remote --heads https://github.com/tinycld/tinycld "refs/heads/$ref") || exit 1
    if [ -n "$found" ]; then core_ref=$ref; break; fi
done
```

A feature with a required peer finds that peer in the same way. The workflow must also start on `v1`: the `mail` workflow of today starts only for `main`. `feature-ci.yml` in this directory is the workflow that a feature repo copies.

Its job `check` runs `pnpm run check --package <name>`. This also runs the unit tests of core that read all packages (`APP_WIDE_TESTS` of `scripts/check-run.mjs`), and reads the files of the feature repo (`scripts/feature-files.mjs`). Its job `native` builds the iOS and Android bundles of the app with the feature, with Hermes bytecode.

**It did not run on GitHub.** On 2026-12-31, on macOS, a script ran the `run` commands of each job for a small feature with a page, a collection, a migration, a help topic, a unit test, a server test and one spec, with no peer. The actions of GitHub did not run: a local clone replaced each checkout, the app was the commit of the branch and not the one of `v1`, and the Ferrobase build of the pin was in the cache. So these are not proven: the cache and the build of Ferrobase, the install of the build tools and of Chromium on Linux, the clone of a peer, and a feature with `HAS_E2E: 'false'`.

### The isolation check in the CI of core

A clone of core alone has no feature name to search for. So the job `isolation` of `ci.yml` runs `node scripts/clone-features.mjs`, then `node scripts/core-isolation.mjs`.

- The script asks GitHub for each public repo of the organization that has a `manifest.ts` on `v1`, and clones it. No file lists the features.
- The job sees only public feature repos. A private one is not checked.
- A feature with a `schema.ts` stays as it is, and the check searches for its name and its collections. If its manifest is still the old one, Ferrobase refuses it and the job fails.
- For a feature with no `schema.ts`, the script keeps only the name, because Ferrobase refuses the old manifest. It writes a manifest with the version `1.0.0`, so that a ported feature can have it as a peer with the range `^1.0.0`. The check then searches only for the name.
- The script fails when GitHub refuses a read, and when it finds no feature.
- Do not run the script in a lane. It stops when the directory of a feature is already there.

### The role of `@tinycld/bootstrap`

- **Until the switch:** no change. The CI of `main` runs `npx @tinycld/bootstrap@latest`, so a new major version for `v1` under `latest` would break production CI.
- **On `v1`:** not used. Most of its work is the generated root, and this layout has none. What stays is the clone of the repos, the pinned binary and the first commands. The base lane writes them as `scripts/lane.mjs` in the `tinycld` repo, with `make`, `add <repo>` and `remove`.
- **After the switch:** remove it. Its scaffold of a new package becomes `ferrobase new package`, which Ferrobase plans (`docs/specs/2026-12-14-packages-4-design.md:22`).
- **The `detached-dev` skill** does not change before the switch, because `main` uses it. On `v1`, the `CLAUDE.md` in the root of this repo has its stages (Plan 1, Task 6), with `scripts/lane.mjs` in place of the bootstrap command, `ferrobase dev --seed` in place of `db:reset`, and `scripts/lane.mjs remove` in place of the delete of the workspace. At the switch, the skill gets the same text.

### Names

A package name matches `^[a-z][a-z0-9]{0,31}$` and must equal its directory name (`README.md:1155`).

- `google-takeout-import` cannot be a package name. Decided by the owner (2026-12-21): the package name is `gtakeout`, cloned into `packages/gtakeout`. The repo name and the npm name do not change.
- `core` is a free name since `4f345674` (G1). `ferrobase` is reserved: it is the name of the built-in schema. `mail` waits for G2.
- The stub packages of the tests lose their hyphens (`test-harness.md`).

## Shared client code of core

The design kept the import paths `@tinycld/core/ui/...`. The texts have a side now (`core-layout.md`), and the facts below stay. The feature packages use 169 such paths (`core-import-map.md`). Ferrobase refuses them: a client file of a package can import its own files, npm modules and the schema of a required peer (`README.md:2084`).

A page of the package `notes` imported a file of a shared library. The library was in five places:

| Place of the library | Import | Result of `ferrobase build` |
|---|---|---|
| A required peer, `packages/base/ui/` | `@tinycld/base/ui/label` (workspace link) | `client_cross_package_import` |
| The same | `../../base/ui/label` | `client_cross_package_import` |
| The app, `lib/kit/`, linked in `node_modules` | `@tinycld/kit/label` | `client_cross_package_import`, "a file of the app" |
| Outside the app, linked in `node_modules` | `@tinycld/outkit/label` | Refused: "is outside the package" |
| A real copy in `node_modules` (`file:lib/kit`) | `@tinycld/kit/label` | Exit 0 |

The full text of the first error:

```
error: packages/notes/routes/about.tsx: client_cross_package_import: packages/notes/routes/about.tsx (package notes) imports @tinycld/base/ui/label, a file of base; a client file of a package may import its own files, npm modules and the schema of a required peer
```

More facts from the same proof:

- The shell can import client files of a package: `app/index.tsx` with `@tinycld/base/ui/label` gave exit 0.
- The copy in `node_modules` can import the schema of the package `base`: exit 0.

**Decision: G25 is a Ferrobase addition (by the owner, 2026-12-21), and the pin `2e5c2431` has it.** A package publishes modules with `exports`, and a package that has it as a peer imports them by the npm name (`@tinycld/core/...`). The import of an optional peer has the marker `?optional`, and it is safe when that package is not present. So the UI of core stays in `packages/core/`. The table above is of the time before it: a path to a file of another package is still refused. The forms are in "Imports between packages" of `CONVERSION.md`.

**Server code** imports a module of a peer in the same way, when the module is pure (G50).

## Imports of core

A file of the app or of core imports core by name, and the text names the side: `@tinycld/core/client/<path>`, `@tinycld/core/server/<path>` or `@tinycld/core/shared/<path>`. `core-layout.md` says what each folder holds and what a feature may import. The name finds `<path>.ts`, `<path>.tsx`, `<path>/index.ts` and `<path>/index.tsx`, and the `.web` or `.native` file of the platform.

**Decision: `tsconfig.json` has `"@tinycld/core/*": ["./packages/core/*"]` in `paths`, and since `2e5c2431` `packages/core/package.json` has an `exports` map.** The app and core find a file through `paths`, a feature through the map.

- **A list of targets works and was refused** (decided by the owner, 2026-12-22). With `["./packages/core/client/*", "./packages/core/shared/*", …]`, the old texts without a side stay valid. A trial at `27adc964` worked in `tsc`, the web, iOS and Android builds, `dev` on web and on an iOS simulator, Playwright, and Vitest with `resolve.tsconfigPaths`. `dev` on Android was not tried. The reason of the refusal: a text must show which file it imports.
- **The targets of the map have no extension** (`"./client/*": "./client/*"`). One with an extension hides the `.web` and `.native` files.
- **An internal folder has only a target for `types`, not `null`.** `ferrobase types` writes the map into the project of each feature. With `null`, `tsc` in a feature does not find the internal files that the public files of core import by name. Tried again on 2026-12-23 at `6fcd7676`, with a feature that imports a type of `shared/lib/forms/definition`: 7 errors TS2307 in files of core (`shared/lib/forms/definition.ts`, `client/lib/sentry.ts`), and the type became `any`, so a wrong value had no error. With the target for `types`, the only error was the wrong value. The build refuses an internal import of a feature in both cases, with `package_export_missing`. `tsc` does not refuse an `import type` of an internal file, so the check of `scripts/core-layout.mjs` stays.
- `packages/core/server/internal/package-imports.test.ts` proves what the build permits and refuses to a feature. The types that a feature gets are proved by the step "tsc of the fixture packages" of `pnpm run check`.
- **Each feature has its own TypeScript project,** and the one of the app does not read the features: see "Types of a feature" in `CONVERSION.md`. `pnpm run check` runs all of them.
- Without the `paths` entry, Playwright and a config file fail: the module search of Node adds no extension.
- The fixture packages of `tests/fixtures/packages/` are packages that use these texts: a `.tsx` file, a directory with `index.tsx` and a file with a `.native` version. With the links of an e2e run, `ferrobase build`, `build-native`, `tsc -p packages/shortcutstub` and Biome take them. A fixture needs one file more than a feature, `tests/fixtures/tsconfig.json`: see "Stub packages" in `test-harness.md`.

The proof (2026-12-22, Ferrobase `4f345674`) used one probe file for each form: a `.ts` file, a `.tsx` file, a directory with `index.tsx`, a file with `.web` and `.native` versions, and a pair with no plain file. The probe is not in the repo.

| Tool | Result |
|---|---|
| Web build, in Chromium | Each form works. The web file is used |
| Native build, iOS and Android | Each form works. The bundle has the native files and not the web files |
| `tsc --noEmit` | Each form works |
| Vitest | Each form works. The web file is used, because of `resolve.extensions` in `vitest.config.ts` |
| Playwright, in a spec | Each form works but the pair with no plain file, which was not tried. The plain file is used, not the web file |
| A config file of Vitest or Playwright | An import by name works, with no extension in the text |
| `ferrobase dev`, in Chromium and on an iOS simulator | Each form works. A change of the component with the relative import was a hot update on both, and it still read the same instance: the same id, and count 4. Android was not run |

**One instance.** The probe module had a random id and a counter. Three importers read them: a route, a component of core that imports the module by name, and one that imports it by a relative path. All three got the same id, and the counts were 1, 2 and 3. So `preserveSymlinks` in `tsconfig.json` does not load a module of core two times.

**A scratch copy of a lane.** Put it in a new directory with no `node_modules` in any directory above it, for example one from `mktemp -d`. Copy `node_modules` and `../ferrobase` with `cp -cR`, and do not link them. On 2026-12-22, a copy was below a directory with a link `node_modules` to the lane. `ferrobase dev --native ios` then had `@react-navigation/native` two times, and the app stopped with `Tried to register two views with the same name ReactNavigationCornerInsetView`. The same copy in a directory from `mktemp -d` had it one time. In the bundle of `dev`, a module from outside the app has a name such as `@m/403`: the bad copy had 1275 of them, the good one 46. `build-native` had one copy in both cases, so it does not show the error. `scripts/one-core.mjs` also looks for two copies of `@react-navigation`, but only in the web build.

**Limit.** Vitest and Playwright run in Node, which cannot load `react-native` or `one`. A spec and an e2e helper import only files of core that do not reach these modules. For a unit test, `vitest.config.ts` puts React Native Web in place of `react-native`, and `tests/unit-setup.ts` has a stub of `one`. `client/lib/store` uses `localStorage` on web and in tests, and `One.Storage` only in the native file.

### The list of import texts

The lists in `packages/core/exports/` have the texts of the public modules of core, one file for each area. `base.txt` has the areas `ui`, `shell`, `lib` and `data`. Its texts are what the features import, and the modules that the documents tell them to use. `scripts/prove-imports.mjs` builds a temporary route with them, because the build of the app reads only what a route imports. The app refuses a text of `server/`, so those texts, and those of `shared/`, are built in the server code of core, in a temporary copy of the app. `pnpm run check` runs `tsc`, the web build and the server build, and the CI job `import-proof` makes the same builds and also the iOS and the Android bundles.

`scripts/import-texts-testing.txt` has the texts of the area `testing` (`e2e-helpers`, `playwright-config`, `server-test-helpers` and `vitest-config`) and `server/lib/load-env`, which a script of `contacts` uses. Only Node loads these files. `pnpm run check` loads each one in its tool, with `prove-imports.mjs --testing`. In the CI, this step is the job `import-proof-testing`.

**The proof checks that each path loads. It does not check the names that a feature imports from it.** On 2026-12-22, a script outside the repo compared the names in the feature repos with the files here. These were missing: `serverFetch` and `setResolvedAddress` (replaced, see `CONVERSION.md`), `useSafeAreaInsets` of `lib/use-safe-area` (use `useDeviceInsets` of the same file), `urlFromState` of `lib/use-url` (it is in `lib/url-from-state`), `ORG_INFO_QUERY_KEY` of `lib/use-org-info` (gone: a unit test of `books` uses it, and must answer the request for `/api/core/public-config` in its place), and helpers of e2e specs: `publishForm` and `visitAnonymously` (lane 1b), `downloadReport`, `cellOf` and `hubRow` (lane 1c), and others of the reports and the forms. The type check of a feature in `packages/` finds each one.

A lane that moves an area adds the texts of that area: see "Add a file" in `core-layout.md`. To prove that each old text of the features has a new one, or a reason with a lane, set `REPOS` to the directory that holds the clones of the feature repos:

```bash
REPOS=<directory> SCRATCH=$(mktemp -d)
for r in mail drive calendar contacts boards books text calc google-takeout-import; do
    git -C "$REPOS/$r" grep -hoE "@tinycld/core/[A-Za-z0-9/_.-]+['\"]" origin/main -- '*.ts' '*.tsx'
done | tr -d "'\"" | sort -u | sed "s/.*/import '&'/" > "$SCRATCH/texts.ts"
node scripts/rewrite-core-imports.mjs "$SCRATCH"
```

The output has one line for each text with no new one: its lane and its note from `scripts/import-texts-missing/`, or "no file of core has this text", which is an error in the lists. On 2026-12-22, the 281 old texts gave 115 new ones and 166 reasons. A feature that is ported has its code on `v1`: use `origin/v1` for it.

## The page of the native editor

On iOS and Android, the rich text editor is a page in a web view. The page is one HTML text with its script inside. The bundler of the app cannot make it, so `scripts/build-editor-page.mjs` does.

A package has a page when it has these two files in `packages/<name>/client/editor-page/`. Core has the same files in `packages/core/client/internal/editor-page/`.

| File | Content |
|---|---|
| `index.html` | The page, with a `<head>` and one `<script src="entry.ts"></script>` |
| `entry.ts` | The script. It imports core and its own package by name |

The script writes `page.generated.ts` beside them, with the page as `editorHtml`. With only one of the two files, it fails and names the other one.

- **You do not run the script by hand.** `pnpm install` (the `postinstall`), `check`, `e2e` and `prove-imports.mjs` build all pages. After a pull, run `pnpm install`. The one exception is a release bundle: its steps in `native-trial.md` ("The bundle of the binary") are commands of Ferrobase, and they start with the script.
- **`pnpm run dev` builds a page again** after a change of its HTML, its script or a file that the script imports. The app then gets the new bundle. A build error shows in the terminal with its file and line, and the last good page stays. `ferrobase dev` with no `pnpm run` does not do this. After a change of `package.json` or `tsconfig.json`, start `dev` again.
- The script writes a file only when its text changes.
- Git ignores the page of core. A feature is a repo of its own, so its `.gitignore` needs the line `/client/editor-page/page.generated.ts*`. The script fails without it, and the error has the line. Biome reads no `*.generated.ts`.

## The files of the PDF viewer

The browser loads the worker of `pdfjs-dist` and two style sheets of `react-pdf` by their address. `scripts/copy-pdf-assets.mjs` copies them from `node_modules/` to `public/pdf-viewer/`, and Git ignores that directory. `pnpm install`, `check` and `e2e` run the script, so the worker always has the version of the installed viewer: another version refuses to work. After a pull, run `pnpm install`.

## Evidence

All work was in a scratch directory, with copies of `example/` and `client/` from `git archive origin/main`. `$FB` is the copied binary.

| # | Layout | Commands | Result |
|---|---|---|---|
| 1 | `packages/notes` is a link to a directory outside the app. No `node_modules` above that directory. | `$FB package check --app example` | Exit 0. Order: `dav, drive, notes` |
| 2 | The same | `$FB build --app example --out out1` | Exit 1: `Could not resolve '@ferrobase/client/seed' in ../notes/seed.ts`, and three more like it |
| 3 | A pnpm workspace root above the app and `notes`, with the link | `pnpm install`, `$FB build` | Exit 1, the same error |
| 4 | As 3, with `@ferrobase/client` also in the `package.json` of the root | `pnpm install`, `$FB build` | Exit 0 |
| 5 | `notes` is a git repo in `packages/notes` of the app, with its own `package.json` | `pnpm install`, `$FB package check`, `$FB build` | Exit 0 |
| 6 | As 5, and a peer of `notes` gets a new field | `$FB build` | Exit 1: `ferrobase-fields.ts differs from the text that ferrobase types writes`. `$FB types --app .` wrote the new field |
| 7 | As 5 and as 4 | `dev` from both directories, then a change of `routes/about.tsx` in each `notes` | A `built` event for the changed file in each one |
| 8 | The lane sequence, from two git repos | "What `make` runs" above, after two clones, then `pnpm exec vitest run` | Exit 0; 3 test files and 6 tests passed. The same result on Node 24.11.1 and on Node 26.14.0 |

So a local package outside the app directory is accepted. It needs no gap row. It needs its npm modules in a `node_modules` that is above it.

## Alternatives refused

| Alternative | Reason |
|---|---|
| Sibling repos, with a link `packages/<name>` to each one (rows 1 to 4) | It works, but it needs a generated root with a `package.json`, a workspace file and a second entry for `@ferrobase/client`. That is the work of bootstrap today. It also needs one link for each feature. It has no advantage over a clone in `packages/` |
| Git submodules | The `tinycld` repo would name each feature, and core must not name a package. Each feature change would also need a commit in core |
| npm packages in `ferrobase.packages`, from the registry | Each change would need a publish. It is a good form for a release, not for development. A release lane decides it later |
| npm packages in `ferrobase.packages`, from a git URL or a `file:` range in the `package.json` of the app | Ferrobase accepts what pnpm puts in `node_modules` (`README.md:1436`): `package check` gave exit 0 for a git range. But the files there are a copy, not a clone that a developer can edit and commit. `dev` watches nothing under `node_modules` (`README.md:2170`), and `ferrobase types` writes no file there (`README.md:1436`) |
| The same with a `link:` range to a sibling clone | `package check` gave exit 0. `build` gave exit 1 with the error of row 2, so it also needs a root above the sibling. `types` writes no file into it. It has no advantage over a clone in `packages/` |
| A git source of Ferrobase itself | It does not exist. It is sub-part 4h, "planned only when an app needs it" (`docs/specs/2026-12-14-packages-4-design.md:29` and `:71`) |
| `ferrobase package install <path>` | It makes an operator package in one data directory. `dev` and `test-server` run no operation: `operations_need_serve` (`README.md:1341`) |
| One shared directory for all lanes | Lanes need different branches of core and of the same feature at one time |
| Git worktrees in place of clones | The remove step must also clean the main repo, and one branch cannot be in two worktrees. A clone is independent |

## Not verified

- A real feature repo in this layout. The real `tinycld` repo with no feature works in it, and so does the small feature of "The CI of a feature repo".
- The app with a feature clone on a device, and the refused imports in a native build. The bundles with a feature clone build for both platforms, and the app with no feature runs on both (`native-trial.md`).
- Biome in a clone that the parent repo ignores.
- `feature-ci.yml` on GitHub, in a feature repo. The CI of `tinycld`, `scripts/get-ferrobase.mjs` and the build of Ferrobase from source are proven: they passed on the pull request of the base lane (2026-12-22).
- Rows 1 to 7 of "Evidence" on Node 26. They ran on Node 24.11.1, which is older than the `>=26` that the client and `tinycld` need. Only row 8 ran on both.

## Work for other lanes

- **Before the first lane:** nothing. The `v1` branch is on the remote of `tinycld` and of the nine feature repos (2026-12-21).
- **Base lane:** `ferrobase-version.json`, `scripts/get-ferrobase.mjs`, `scripts/lane.mjs`, `.gitignore`, `pnpm-workspace.yaml`, the v1 workflows, and `CLAUDE.md`, the rules file of v1. The change of the `detached-dev` skill waits for the switch.
- **Each lane** ("this file" is `CLAUDE.md`): A lane that changes a rule, a command or a path changes this file in the same PR. A lane that finds a new kind of change writes the recipe in `CONVERSION.md`.
- **Each package lane:** commit the `.gitignore` and the `tsconfig.json` of "Types of a feature" in `CONVERSION.md`.
