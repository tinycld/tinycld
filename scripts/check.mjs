// The one check of this app: each step runs, also after a failure, so one run shows each problem.
//   pnpm run check [--package <name>]
// The CI divides the steps between jobs, and gives `--ci-job <name>` for the steps of one job (scripts/check-run.mjs).
// The job of Vitest also has `--shard <n>/<total>`.
import './node-version.mjs'
import { spawnSync } from 'node:child_process'
import {
    copyFileSync,
    cpSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildEditorPages } from './build-editor-page.mjs'
import { buildApp } from './build-warnings.mjs'
import {
    featureProjects,
    runSteps,
    shardArgs,
    shardOutcome,
    stepsOfJob,
    testFilters,
    typesWithLinks,
    withTypes,
} from './check-run.mjs'
import { holdOf } from './clone-lock.mjs'
import { copyPdfAssets } from './copy-pdf-assets.mjs'
import { featureNames } from './core-isolation.mjs'
import { fixtureNames, withFixtures } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { checkLockfile } from './lockfile.mjs'
import { coreOutcome, sourcesOf } from './one-core.mjs'
import { outDirsOf } from './out-dirs.mjs'
import { strayTests } from './stray-tests.mjs'
import { renameBindings, startProjects, writtenAgain } from './type-files.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE_DIR = resolve(APP_DIR, '../ferrobase')
const FERROBASE = join(FERROBASE_DIR, 'ferrobase')
const STALE_LOCKFILE = /ERR_PNPM_\w*(OUTDATED_LOCKFILE|LOCKFILE_CONFIG_MISMATCH|NO_IMPORTER)/
const UPDATE_LOCKFILE =
    'To update pnpm-lock.core.yaml: with no feature clone in packages/, run `pnpm install`, copy pnpm-lock.yaml to pnpm-lock.core.yaml, and commit it.'

// pnpm can hand the `--` of `pnpm run check -- --package x` to the script
const args = process.argv.slice(2).filter(arg => arg !== '--')
const {
    package: only,
    'ci-job': ciJob,
    shard,
} = parseArgs({
    args,
    options: {
        package: { type: 'string' },
        'ci-job': { type: 'string' },
        shard: { type: 'string' },
    },
}).values
// A name with no directory would run nothing and pass
if (only !== undefined && !existsSync(join(APP_DIR, 'packages', only, 'manifest.ts'))) {
    console.error(`no package in packages/: ${only}`)
    process.exit(1)
}
const scope = only === undefined ? [] : [`packages/${only}/`]

function run(command, commandArgs, { cwd = APP_DIR, env = {} } = {}) {
    return outcomeOf(
        spawnSync(command, commandArgs, {
            cwd,
            env: { ...process.env, ...env },
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
        })
    )
}

function outcomeOf(result) {
    const signal = result.signal ? `stopped by signal ${result.signal}` : undefined
    const output = [result.stdout, result.stderr, result.error?.message, signal]
        .filter(Boolean)
        .join('\n')
    if (result.status !== 0) return { status: 'failed', output }
    // A warning goes to stderr, and a passing step must not hide it
    const shown = result.stderr.trim() ? output : undefined
    return { status: 'ok', output: shown, stdout: result.stdout }
}

const skipped = reason => ({ status: 'skipped', reason })
const bin = (name, commandArgs, options) =>
    run(join(APP_DIR, 'node_modules/.bin', name), commandArgs, options)
const ferrobase = (...commandArgs) => run(FERROBASE, [...commandArgs, '--app', '.'])

function types() {
    startProjects(APP_DIR)
    const result = spawnSync(FERROBASE, ['types', '--app', '.'], {
        cwd: APP_DIR,
        encoding: 'utf8',
    })
    const outcome = outcomeOf(result)
    if (outcome.status === 'failed') return outcome
    renameBindings(APP_DIR)
    const files = writtenAgain(APP_DIR, result.stdout)
    if (files.length === 0) return outcome
    const rule = 'These files were not current. They are written again: commit them.'
    return { status: 'failed', output: [rule, ...files].join('\n') }
}

// Each feature has its own TypeScript project: `ferrobase types` writes there which files its peers export
function featureTypes() {
    const features = featureNames().filter(name => only === undefined || name === only)
    if (features.length === 0) return skipped('no feature package to check')
    return typesOf(features)
}

// The fixture packages are features for this step: it links them, so their types are those that a feature gets. With
// `--package`, only those of that feature
async function fixtureTypes() {
    const features = only === undefined ? undefined : [only]
    if (features && fixtureNames(APP_DIR, features).length === 0) {
        return skipped(`packages/${only} has no fixture package`)
    }
    const links = () =>
        typesWithLinks({
            types,
            migrate: () => ferrobase('migrate', 'check'),
            compile: () => typesOf(fixtureNames(APP_DIR, features)),
        })
    // `runSteps` holds the lock
    return withFixtures(APP_DIR, links, { isLocked: true, features })
}

function typesOf(names) {
    const outcomes = names.flatMap(name => {
        const { missing, projects } = featureProjects(APP_DIR, name)
        if (missing.length > 0) {
            return missing.map(config => {
                const output = `${config} is not there. See "Types of a feature" in CONVERSION.md.`
                return { status: 'failed', output }
            })
        }
        return projects.map(project => bin('tsc', ['--noEmit', '-p', project]))
    })
    const output = outcomes.flatMap(outcome => outcome.output ?? []).join('\n')
    const isFailed = outcomes.some(({ status }) => status === 'failed')
    return { status: isFailed ? 'failed' : 'ok', output }
}

function listSpecs() {
    if (!existsSync(join(APP_DIR, 'playwright.config.ts')))
        return skipped('no playwright.config.ts')
    // Playwright fails when a filter matches no spec
    if (
        only !== undefined &&
        globSync(`packages/${only}/**/*.spec.ts`, { cwd: APP_DIR }).length === 0
    ) {
        return skipped(`no spec in packages/${only}`)
    }
    return bin('playwright', ['test', '--list', ...scope])
}

// pnpm-lock.core.yaml is the lockfile of core alone: a clone in packages/ adds dependencies that it must not hold.
// pnpm compares it in a scratch copy, because it reads only pnpm-lock.yaml, which here is local state.
function lockfile() {
    const packagesDir = join(APP_DIR, 'packages')
    const members = existsSync(packagesDir)
        ? readdirSync(packagesDir).filter(name => !name.startsWith('.'))
        : []
    const features = members.filter(name => name !== 'core')
    if (features.length > 0) return skipped(`packages/ holds ${features.join(', ')}`)

    const scratch = mkdtempSync(join(tmpdir(), 'tinycld-lockfile-'))
    try {
        const app = join(scratch, 'app')
        mkdirSync(app)
        // `@ferrobase/client` is `link:../ferrobase/client`
        symlinkSync(FERROBASE_DIR, join(scratch, 'ferrobase'))
        for (const file of ['package.json', 'pnpm-workspace.yaml', 'patches']) {
            cpSync(join(APP_DIR, file), join(app, file), { recursive: true })
        }
        copyFileSync(join(APP_DIR, 'pnpm-lock.core.yaml'), join(app, 'pnpm-lock.yaml'))
        for (const name of members) {
            const manifest = join('packages', name, 'package.json')
            if (!existsSync(join(APP_DIR, manifest))) continue
            mkdirSync(join(app, 'packages', name), { recursive: true })
            copyFileSync(join(APP_DIR, manifest), join(app, manifest))
        }
        const result = outcomeOf(checkLockfile(app))
        // pnpm names its own pnpm-lock.yaml and its own commands, which do not update the committed file
        if (result.status === 'failed' && STALE_LOCKFILE.test(result.output)) {
            result.output += `\n${UPDATE_LOCKFILE}`
        }
        return result
    } finally {
        rmSync(scratch, { recursive: true, force: true })
    }
}

// The build of the app reads only what a route imports, so a file of core that no route uses yet can be broken there.
// The CI job `import-proof` makes the builds of `--web` and also the native builds, so `check-run` has no such step.
function proveImports(mode, file) {
    // It needs the lock that this process holds
    const env = holdOf(process.pid)
    return run(process.execPath, ['scripts/prove-imports.mjs', mode, file], { env })
}

const proveTestingImports = () => proveImports('--testing', 'scripts/import-texts-testing.txt')

function unitTests() {
    const vitestArgs = ['run', ...shardArgs(shard, ciJob), ...testFilters(only)]
    const outcome = bin('vitest', vitestArgs, { env: { FERROBASE_BIN: FERROBASE } })
    return shard === undefined ? outcome : shardOutcome(outcome)
}

function isolation() {
    if (featureNames().length === 0) return skipped('no feature package in packages/')
    return run(process.execPath, ['scripts/core-isolation.mjs'])
}

function pdfAssets() {
    copyPdfAssets()
    return { status: 'ok' }
}

let isBuilt = false

function build() {
    const outcome = buildApp(APP_DIR)
    isBuilt = outcome.status === 'ok'
    return outcome
}

/** Runs `step` with the names of the feature packages in the scope, or skips it when there is none. */
function withFeatures(step) {
    const features = featureNames().filter(name => only === undefined || name === only)
    if (features.length > 0) return step(features)
    return skipped(
        only === undefined ? 'no feature package in packages/' : `${only} is no feature package`
    )
}

function guards(features) {
    // After a failed build, the build directory can hold an older one
    if (!isBuilt) return { status: 'failed', output: 'It reads the build, and the build failed.' }
    return run(process.execPath, ['scripts/package-guards.mjs', ...features])
}

const terms = features => run(process.execPath, ['scripts/package-terms.mjs', ...features])

const reportSources = features => run(process.execPath, ['scripts/report-sources.mjs', ...features])

const featureFiles = features => run(process.execPath, ['scripts/feature-files.mjs', ...features])

function biome() {
    // A package of only Markdown or SQL has no file for Biome. With no `--package`, no file means a broken config.
    const unmatched = only === undefined ? [] : ['--no-errors-on-unmatched']
    return bin('biome', ['check', '--error-on-warnings', ...unmatched, ...scope])
}

async function strays() {
    const { default: vitestConfig } = await import('../vitest.config.ts')
    const { include } = vitestConfig.test
    const root = only === undefined ? undefined : `packages/${only}`
    const files = strayTests({ appDir: APP_DIR, include, root })
    if (files.length === 0) return { status: 'ok' }
    const rule = `Vitest does not run these files. It runs only ${include.join(' and ')}:`
    return { status: 'failed', output: [rule, ...files].join('\n') }
}

export const steps = [
    // First: core and the features import these files, and a pull can bring a new page
    ['pages of the native editors', () => buildEditorPages(APP_DIR).then(() => ({ status: 'ok' }))],
    // Before `ferrobase types`, which then writes the files of the app again for the packages that stay
    ['tsc of the fixture packages', fixtureTypes],
    ['ferrobase types', types],
    ['ferrobase package check', () => ferrobase('package', 'check')],
    ['ferrobase ota patch --check', () => ferrobase('ota', 'patch', '--check')],
    ['ferrobase migrate check', () => ferrobase('migrate', 'check')],
    ['files of the PDF viewer', pdfAssets],
    ['tsc --noEmit', () => bin('tsc', ['--noEmit'])],
    ['tsc of the features', featureTypes],
    ['biome check', biome],
    ['node --test', () => run(process.execPath, ['--test', 'scripts/**/*.test.mjs'])],
    ['vitest run', () => withTypes(types, unitTests)],
    ['unit tests outside the Vitest directories', strays],
    ['files of the features', () => withFeatures(featureFiles)],
    ['ferrobase build', build],
    ['guards of the package access', () => withFeatures(guards)],
    ['terms of the packages', () => withFeatures(terms)],
    ['sources of the reports', () => withFeatures(reportSources)],
    ['one copy of core', () => coreOutcome(sourcesOf(resolve(APP_DIR, outDirsOf(APP_DIR).maps)))],
    ['imports of the features', () => proveImports('--web', 'packages/core/exports')],
    ['imports of configs and specs', () => withTypes(types, proveTestingImports)],
    ['playwright test --list', listSpecs],
    ['layout of core', () => run(process.execPath, ['scripts/core-layout.mjs'])],
    [
        'package level of the read rules',
        () =>
            run(process.execPath, [
                'scripts/package-level.mjs',
                ...(only === undefined ? [] : [only]),
            ]),
    ],
    [
        'browser code in the native app',
        () =>
            run(process.execPath, [
                'scripts/native-globals.mjs',
                ...(only === undefined ? [] : [only]),
            ]),
    ],
    ['SQL text of the reports', () => run(process.execPath, ['scripts/sql-text.mjs'])],
    [
        'comments of the e2e specs',
        () =>
            run(process.execPath, [
                'scripts/spec-rules.mjs',
                ...(only === undefined ? [] : [only]),
            ]),
    ],
    [
        'words and help links',
        () =>
            run(process.execPath, ['scripts/app-text.mjs', ...(only === undefined ? [] : [only])]),
    ],
    [
        'gap numbers',
        () =>
            run(process.execPath, [
                'scripts/gap-numbers.mjs',
                ...(only === undefined ? [] : [only]),
            ]),
    ],
    ['core isolation', isolation],
    ['lockfile', lockfile],
]

async function main() {
    // The one failure that stops the run: with another binary, each later result is of the wrong version, and
    // `ferrobase types` writes the wrong files
    const problem = pinProblem(APP_DIR)
    if (problem) throw new Error(problem)
    // Before the first step: a wrong `--shard` runs nothing
    shardArgs(shard, ciJob)
    if (await runSteps(APP_DIR, stepsOfJob(steps, ciJob))) process.exitCode = 1
}

// A test imports the list of the steps
if (import.meta.main) {
    try {
        await main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
