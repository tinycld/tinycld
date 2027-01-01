// The e2e run: for each Playwright project that has specs in the arguments, one web build, then Playwright, which starts
// a Ferrobase test server for each worker.
//   pnpm run e2e [files…] [--skip-build] [-- playwright args]
// `alone` (tests/e2e/core-alone) is the app with no package. `app` is all other specs: a run with specs of core links all
// fixture packages (of core and of the features) into packages/ before its build, a run of specs of features only the
// fixtures of those features, and each run removes the links at its end. Each project has its own build, so
// `--skip-build` needs a last build of the same kind: for `app`, with the fixtures or without them.
import './node-version.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { buildEditorPages } from './build-editor-page.mjs'
import { buildApp } from './build-warnings.mjs'
import { copyPdfAssets } from './copy-pdf-assets.mjs'
import { filesOfList, shardArgument, shardFiles } from './e2e-shard.mjs'
import { devProblem, e2eLinks, holdFixtures, linkedFixtures } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { outDirsOf } from './out-dirs.mjs'
import { renameBindings, startProjects } from './type-files.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')
const PLAYWRIGHT = join(APP_DIR, 'node_modules/.bin/playwright')
const SKIP_BUILD = '--skip-build'
const DIRS = outDirsOf(APP_DIR)
const BUILDS = {
    alone: { out: DIRS.aloneBuild, maps: DIRS.aloneMaps },
    app: { out: DIRS.build, maps: DIRS.maps },
}

// pnpm can hand the `--` of `pnpm run e2e -- …` to the script, and after a `--` Playwright reads an option as a file
export function playwrightArguments(args) {
    return args.filter(arg => arg !== '--' && arg !== SKIP_BUILD)
}

/** The count in the output of `playwright test --list`. A list that failed gives none: it must not skip a project. */
export function testCountOf({ status, stdout }) {
    const count = status === 0 ? /^Total: (\d+) tests? in /m.exec(stdout)?.[1] : undefined
    return count === undefined ? undefined : Number(count)
}

function listTests(project, args) {
    const listed = spawnSync(
        PLAYWRIGHT,
        ['test', '--list', '--pass-with-no-tests', `--project=${project}`, ...args],
        { cwd: APP_DIR, encoding: 'utf8' }
    )
    const count = testCountOf(listed)
    if (count === undefined) {
        throw new Error(`cannot list the specs:\n${listed.stdout}${listed.stderr}`)
    }
    return { count, output: listed.stdout }
}

/**
 * The arguments of Playwright for one project. With `--shard`, the specs of this shard are in a test list
 * (e2e-shard.mjs), and there are no arguments when the shard has no spec of the project.
 */
function shardedArguments(project, args) {
    const { shard, rest } = shardArgument(args)
    if (!shard) return args
    const times = JSON.parse(readFileSync(join(APP_DIR, 'scripts/e2e-times.json'), 'utf8'))
    const { count, output } = listTests(project, rest)
    const files = shardFiles(filesOfList(output, count), times, shard)
    console.log(`Shard ${shard.index} of ${shard.total}: ${files.length} spec files of ${project}`)
    if (files.length === 0) return undefined
    const list = join(mkdtempSync(join(tmpdir(), 'tinycld-shard-')), 'tests.txt')
    writeFileSync(list, `${files.join('\n')}\n`)
    return [...rest, `--test-list=${list}`]
}

/** The packages in packages/ that are no fixture: with one, the app is not without a package. */
function features() {
    const linked = new Set(linkedFixtures(APP_DIR))
    return readdirSync(join(APP_DIR, 'packages')).filter(
        name => name !== 'core' && !name.startsWith('.') && !linked.has(name)
    )
}

/** The projects to run. With no spec in any, `app` runs, so that Playwright says that it found none. */
function projectsOf(args) {
    const { rest } = shardArgument(args)
    const found = Object.keys(BUILDS).filter(project => listTests(project, rest).count > 0)
    const [feature] = features()
    if (feature !== undefined && found.includes('alone')) {
        console.log(`No specs of the app with no package: it has packages/${feature}.`)
        return found.filter(project => project !== 'alone')
    }
    return found.length > 0 ? found : ['app']
}

/** Writes the type files of the packages that are in packages/ now: the build refuses old ones. */
function writeTypes() {
    startProjects(APP_DIR)
    const { status } = spawnSync(FERROBASE, ['types', '--app', '.'], {
        cwd: APP_DIR,
        stdio: ['ignore', 'ignore', 'inherit'],
    })
    if (status === 0) renameBindings(APP_DIR)
    return status === 0
}

async function build(project, hasFixtures) {
    await buildEditorPages(APP_DIR)
    copyPdfAssets()
    if (!writeTypes()) return false
    const { status, output } = buildApp(APP_DIR, { ...BUILDS[project], hasFixtures })
    if (status === 'failed') console.error(output)
    return status !== 'failed'
}

let playwright
let isStopped = false

function runPlaywright(project, args) {
    const env = {
        ...process.env,
        FERROBASE_BIN: FERROBASE,
        TINYCLD_E2E_BUILD: BUILDS[project].out,
    }
    return new Promise(done => {
        playwright = spawn(PLAYWRIGHT, ['test', `--project=${project}`, ...args], {
            cwd: APP_DIR,
            stdio: 'inherit',
            env,
        })
        playwright.on('error', error => {
            console.error(`cannot run Playwright: ${error.message}`)
            done(1)
        })
        playwright.on('exit', code => done(code ?? 1))
    })
}

async function runProject(project, { args, isBuilt, hasFixtures }) {
    if (!isBuilt && !(await build(project, hasFixtures))) return 1
    // The build does not let a signal arrive. This does, before a long run starts.
    await setImmediate()
    if (isStopped) return 1
    const own = shardedArguments(project, playwrightArguments(args))
    return own ? runPlaywright(project, own) : 0
}

/** The type files after the links are gone, so that the next command does not read those of the fixtures. */
function writeTypesAgain() {
    const isWritten = writeTypes()
    if (!isWritten) {
        console.error('The type files are still those with the fixtures: run `ferrobase types`.')
    }
    return isWritten
}

async function runProjects(hold, args) {
    const projects = projectsOf(playwrightArguments(args))
    const toLink = projects.includes('app') ? e2eLinks(args, APP_DIR) : undefined
    // Before the first project runs, and not after it
    const problem = toLink ? devProblem(APP_DIR) : undefined
    if (problem) throw new Error(problem)

    const isBuilt = args.includes(SKIP_BUILD)
    let exitCode = 0
    // `alone` is first: it needs packages/ without the fixtures
    for (const project of projects) {
        if (isStopped) return 1
        const hasFixtures = project === 'app' && toLink !== undefined
        if (hasFixtures) hold.link(toLink.features)
        const code = await runProject(project, { args, isBuilt, hasFixtures })
        exitCode ||= code
    }
    return exitCode
}

/** The exit code of `use`, run while `hold` is held: not 0 when `release` says that the types were not written. */
export async function runHeld(hold, use) {
    let exitCode = 1
    let isReleased = false
    try {
        exitCode = await use()
    } finally {
        isReleased = hold.release()
    }
    return isReleased ? exitCode : exitCode || 1
}

// The lock is held for the whole run, with or without the fixtures
function run(args) {
    // It also takes away the links of a killed run, which would add the fixtures to the app of a run of features
    const hold = holdFixtures(APP_DIR, { afterUnlink: writeTypesAgain })
    return runHeld(hold, () => runProjects(hold, args))
}

async function main() {
    const problem = pinProblem(APP_DIR)
    if (problem) throw new Error(problem)

    // A signal must not end this process before the links are gone and the servers are stopped. A signal that reaches
    // only this process goes on to Playwright, which takes the second SIGINT of one Ctrl-C as the same one.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => {
            isStopped = true
            playwright?.kill(signal)
        })
    }
    process.exitCode = await run(process.argv.slice(2))
}

if (import.meta.main) {
    try {
        await main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
