// The one check of this app: each step runs, also after a failure, so one run shows each problem.
//   pnpm run check [--package <name>]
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
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildEditorPage, CORE_PAGE } from './build-editor-page.mjs'
import { buildApp, MAPS_DIR } from './build-warnings.mjs'
import { featureNames } from './core-isolation.mjs'
import { devProblem, fixtureNames, linkFixtures } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { checkLockfile } from './lockfile.mjs'
import { coreOutcome, sourcesOf } from './one-core.mjs'
import { strayTests } from './stray-tests.mjs'
import { startProjects, writtenAgain } from './type-files.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE_DIR = resolve(APP_DIR, '../ferrobase')
const FERROBASE = join(FERROBASE_DIR, 'ferrobase')
const STALE_LOCKFILE = /ERR_PNPM_\w*(OUTDATED_LOCKFILE|LOCKFILE_CONFIG_MISMATCH|NO_IMPORTER)/
const UPDATE_LOCKFILE =
    'To update pnpm-lock.core.yaml: with no feature clone in packages/, run `pnpm install`, copy pnpm-lock.yaml to pnpm-lock.core.yaml, and commit it.'

// pnpm can hand the `--` of `pnpm run check -- --package x` to the script
const args = process.argv.slice(2).filter(arg => arg !== '--')
const only = parseArgs({ args, options: { package: { type: 'string' } } }).values.package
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
    return { status: 'ok', output: result.stderr.trim() ? output : undefined }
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

// The fixture packages are features for this step: it links them, so their types are those that a feature gets
async function fixtureTypes() {
    if (only !== undefined) return skipped('--package names one feature')
    const dev = devProblem(APP_DIR)
    if (dev) return skipped(dev)

    // A signal must not end this process before the links are gone. `spawnSync` hands it over after the command.
    let signal
    const stop = received => {
        signal = received
    }
    const signals = ['SIGINT', 'SIGTERM']
    for (const name of signals) process.on(name, stop)
    const unlink = await linkFixtures(APP_DIR)
    try {
        startProjects(APP_DIR)
        const written = ferrobase('types')
        return written.status === 'failed' ? written : typesOf(fixtureNames(APP_DIR))
    } finally {
        await unlink()
        await setImmediate()
        for (const name of signals) process.off(name, stop)
        if (signal) process.kill(process.pid, signal)
    }
}

function typesOf(names) {
    const outcomes = names.flatMap(name => {
        const config = `packages/${name}/tsconfig.json`
        if (!existsSync(join(APP_DIR, config))) {
            const output = `${config} is not there. See "Types of a feature" in CONVERSION.md.`
            return [{ status: 'failed', output }]
        }
        return [config, `packages/${name}/server/tsconfig.json`]
            .filter(project => existsSync(join(APP_DIR, project)))
            .map(project => bin('tsc', ['--noEmit', '-p', project]))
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
// The CI job `import-proof` also makes the native builds.
function proveImports(mode, file) {
    return run(process.execPath, ['scripts/prove-imports.mjs', mode, file])
}

function isolation() {
    if (featureNames().length === 0) return skipped('no feature package in packages/')
    return run(process.execPath, ['scripts/core-isolation.mjs'])
}

let isBuilt = false

function build() {
    const outcome = buildApp(APP_DIR)
    isBuilt = outcome.status === 'ok'
    return outcome
}

function guards() {
    const features = featureNames().filter(name => only === undefined || name === only)
    if (features.length === 0) {
        return skipped(
            only === undefined ? 'no feature package in packages/' : `${only} is no feature package`
        )
    }
    // After a failed build, `../build` can hold an older one
    if (!isBuilt) return { status: 'failed', output: 'It reads the build, and the build failed.' }
    return run(process.execPath, ['scripts/package-guards.mjs', ...features])
}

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

// The one failure that stops the run: with another binary, each later result is of the wrong version, and
// `ferrobase types` writes the wrong files
const problem = pinProblem(APP_DIR)
if (problem) {
    console.error(problem)
    process.exit(1)
}

const steps = [
    // Before `ferrobase types`, which then writes the files of the app again for the packages that stay
    ['tsc of the fixture packages', fixtureTypes],
    ['ferrobase types', types],
    ['ferrobase package check', () => ferrobase('package', 'check')],
    ['ferrobase ota patch --check', () => ferrobase('ota', 'patch', '--check')],
    ['ferrobase migrate check', () => ferrobase('migrate', 'check')],
    ['page of the native editor', () => buildEditorPage(CORE_PAGE).then(() => ({ status: 'ok' }))],
    ['tsc --noEmit', () => bin('tsc', ['--noEmit'])],
    ['tsc of the features', featureTypes],
    ['biome check', biome],
    ['node --test', () => run(process.execPath, ['--test', 'scripts/**/*.test.mjs'])],
    ['vitest run', () => bin('vitest', ['run', ...scope], { env: { FERROBASE_BIN: FERROBASE } })],
    ['unit tests outside the Vitest directories', strays],
    ['ferrobase build', build],
    ['guards of the package access', guards],
    ['one copy of core', () => coreOutcome(sourcesOf(resolve(APP_DIR, MAPS_DIR)))],
    ['imports of the features', () => proveImports('--web', 'packages/core/exports')],
    [
        'imports of configs and specs',
        () => proveImports('--testing', 'scripts/import-texts-testing.txt'),
    ],
    ['playwright test --list', listSpecs],
    ['layout of core', () => run(process.execPath, ['scripts/core-layout.mjs'])],
    ['core isolation', isolation],
    ['lockfile', lockfile],
]

// A step that throws is a failed step, and the other steps still run
async function outcome(step) {
    try {
        return await step()
    } catch (error) {
        return { status: 'failed', output: error.message }
    }
}

for (const [name, step] of steps) {
    const { status, reason, output } = await outcome(step)
    console.log(`${status.padEnd(8)}${name}${reason ? `: ${reason}` : ''}`)
    if (output) console.log(output.trimEnd())
    if (status === 'failed') process.exitCode = 1
}
