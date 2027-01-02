# The move to `ferrobase lint`, `test unit` and `test e2e`

The next step after the package lanes. This is a list of what changes. No code changes yet: we wait for the commands.

## What the pin has (Ferrobase `237dde5b`)

| Command | At the pin | Source |
|---|---|---|
| `ferrobase test e2e` | Yes: `--app <dir>` and the arguments of Playwright after `--` | Main README, "Web e2e" |
| `ferrobase lint` | No (G184) | `ferrobase --help` |
| `ferrobase test unit` | No (G183) | `ferrobase test --help` |
| `ferrobase test native` | No (G183) | `ferrobase test --help` |

Planned, and not at the pin: one set of targets for all test and lint commands (`--all`, `--package`, a file, a glob; no default), and a CI workflow template for a package repo (lint, unit, e2e in shards).

`ferrobase test e2e` builds the web app one time and runs `node_modules/.bin/playwright test` with `FERROBASE_BIN`, `FERROBASE_APP`, `FERROBASE_PREBUILT` and `FERROBASE_PREBUILT_APP`. It starts no server: the fixture of `@ferrobase/playwright` does.

## Places that change in core (`tinycld/tinycld`)

### Commands

| Place | Now | Change |
|---|---|---|
| `package.json`, `scripts` | `check`, `e2e` | Call the Ferrobase commands, or keep the names as short forms |
| `package.json`, `devDependencies` | `@biomejs/biome` 2.5.1, `vitest`, `@playwright/test` | Use the versions that the commands accept |
| `scripts/check.mjs` | Steps "biome check", "vitest run", "playwright test --list", "unit tests outside the Vitest directories" | The first two call `ferrobase lint` and `ferrobase test unit` |
| `scripts/check-run.mjs` | Shards and filters of Vitest; adds `APP_WIDE_TESTS` to a run of one feature | Arguments of `test unit` |
| `scripts/e2e.mjs`, `scripts/e2e-shard.mjs`, `scripts/e2e-times.json` | The whole e2e run | See "What our scripts do" |

### CI

| Place | Change |
|---|---|
| `.github/workflows/ci.yml`, `check-run` | Lint moves to `ferrobase lint` (now inside `pnpm run check`) |
| `ci.yml`, `unit-tests` | `ferrobase test unit` with its shards |
| `ci.yml`, `e2e`, `e2e-result` | `ferrobase test e2e` with its shards; the step "Write the type files" can go if the command writes them |
| `docs/v1/feature-ci.yml` | The same, and `pnpm exec playwright test --list`. Compare with the template of Ferrobase |
| `.github/actions/ferrobase`, `.github/actions/chromium` | Compare with the template (binary install and cache, browser) |

### Configs

| Place | Change |
|---|---|
| `biome.json` | Base config of `ferrobase lint` plus our rules and excludes |
| `biome-plugins/ferrobase/`, its overrides in `biome.json`, `scripts/ferrobase-rules.test.mjs` | Delete (the README of that directory says so) |
| `biome-plugins/*.grit` (our rules) | Must load in `ferrobase lint` |
| `vitest.config.ts`, `tests/unit-setup.ts`, `tests/server-build-setup.ts`, `tests/shard-sequencer.ts` | Config of `test unit`, or options of it |
| `playwright.config.ts` | `defineFerrobaseConfig`, or read `FERROBASE_PREBUILT` |
| `tests/e2e/harness/global-setup.ts`, `test.ts` | Read `TINYCLD_E2E_BUILD` now; read `FERROBASE_PREBUILT`, or move to `@ferrobase/playwright` |
| `packages/core/package.json` | Exports `./vitest-config` and `./playwright-config` |

### Tests of the tooling

`scripts/check-run.test.mjs`, `e2e.test.mjs`, `e2e-shard.test.mjs`, `feature-ci.test.mjs`, `feature-files.test.mjs` read the scripts, their steps or the template. The tests of lint rules (`*-rule.test.mjs`, `*-rules.test.mjs`, through `scripts/lint-rules.mjs`) run `node_modules/.bin/biome`.

### Documents

`CLAUDE.md` ("Check it", the command block), `CONTRIBUTING.md`, `CONVERSION.md`, `README.md`, `docs/v1/test-harness.md`, `docs/v1/workspace.md`.

## Places that change in contacts, calendar, drive, books and mail

No package has scripts in `package.json`, a Biome config or a Vitest config: it takes them from core.

| Place | Change |
|---|---|
| `.github/workflows/ci.yml` (one copy of `feature-ci.yml` in each of the five; only `PACKAGE` differs) | New template in all five |
| `tests/measure/playwright.config.ts` (contacts, calendar) | Its own config: check that it runs |
| `README.md` (all five), `books/docs/v1-measurements.md` | The commands |

## What our scripts do that the commands do not, at the pin

Each line needs a place: in Ferrobase, or in a script of ours that calls the command.

### Before and around a run

- Refuse a Ferrobase binary that is not the pin (`pinProblem`).
- One lock for the clone, so that no build and e2e run mix.
- Link the fixture packages of core and of each feature into `packages/`, and remove the links after the run.
- Write the type files (`ferrobase types`), fix the names of G216, write the empty `tsconfig.ferrobase.json` of G99.
- Build the pages of the native editors and copy the files of the PDF viewer.

### `scripts/e2e.mjs`

- Two Playwright projects with two builds: `alone` (core with no package) and `app`.
- A run with specs of features links only their fixtures.
- Fail on a new build warning (`build-warnings.mjs`).
- Shards by the measured time of each spec file.
- `--skip-build`.
- Send `SIGINT`, `SIGTERM` and `SIGHUP` on, and still remove the links. `test e2e` does not send `SIGINT` on.

### Unit tests

- Two projects, `web` and `native`, with their platform file extensions and aliases.
- One server build for all tests of a run.
- The React Compiler on the files that need it, and the worklets plugin.
- A run of one feature also runs the tests of core that judge it.
- Fail for a test file that no project runs.
- Fail when a shard did not divide the files.

### `scripts/check.mjs`, which no command replaces

`ferrobase types`, `package check`, `ota patch --check`, `migrate check`, `build`, `tsc` of the app, of each feature and of the fixtures, `node --test` of the scripts, the import proofs, layout of core, core isolation, the lockfile, SQL text of the reports, comments of the specs, words and help links, gap numbers, and the guards, terms and report sources of the features.

## Order

1. Wait for G183 and G184 on a pin.
2. Core: config and commands, then its CI.
3. The template, then the five packages.
4. No new package starts before that.

## To ask Ferrobase

- Does `lint` load the Grit plugins and overrides of the app?
- Does `test unit` take the Vitest config of the app (two projects, global setup, plugins)?
- Does `test e2e` discover packages, link their fixture packages and write the type files?
- Can `test e2e` build two kinds of the app (with no package, and with all)?
