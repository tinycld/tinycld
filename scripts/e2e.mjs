// The e2e run: one web build, then Playwright, which starts a Ferrobase test server for each worker.
//   pnpm run e2e [files…] [--skip-build] [-- playwright args]
// A run with specs of core links the fixture packages into packages/ before the build, and removes the links at its
// end. So `--skip-build` needs a last build of the same kind: with the fixtures, or without them.
import './node-version.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { buildEditorPage, CORE_PAGE } from './build-editor-page.mjs'
import { buildApp } from './build-warnings.mjs'
import { linkFixtures, needsFixtures, removeFixtureLinks } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { startProjects } from './type-files.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')
const SKIP_BUILD = '--skip-build'

const problem = pinProblem(APP_DIR)
if (problem) {
    console.error(problem)
    process.exit(1)
}

// pnpm can hand the `--` of `pnpm run e2e -- …` to the script, and after a `--` Playwright reads an option as a file
const args = process.argv.slice(2)
const playwrightArgs = args.filter(arg => arg !== '--' && arg !== SKIP_BUILD)

// A signal must not end this process before the links are gone and the servers are stopped. A signal that reaches only
// this process goes on to Playwright, which takes the second SIGINT of one Ctrl-C as the same one.
let playwright
let isStopped = false
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        isStopped = true
        playwright?.kill(signal)
    })
}

/** Writes the type files of the linked fixtures: the build refuses old ones. */
function writeTypes() {
    startProjects(APP_DIR)
    const { status } = spawnSync(FERROBASE, ['types', '--app', '.'], {
        cwd: APP_DIR,
        stdio: ['ignore', 'ignore', 'inherit'],
    })
    return status === 0
}

async function build(hasFixtures) {
    await buildEditorPage(CORE_PAGE)
    if (hasFixtures && !writeTypes()) return false
    const { status, output } = buildApp(APP_DIR)
    if (status === 'failed') console.error(output)
    return status !== 'failed'
}

function runPlaywright() {
    return new Promise(done => {
        playwright = spawn(
            join(APP_DIR, 'node_modules/.bin/playwright'),
            ['test', ...playwrightArgs],
            { cwd: APP_DIR, stdio: 'inherit', env: { ...process.env, FERROBASE_BIN: FERROBASE } }
        )
        playwright.on('error', error => {
            console.error(`cannot run Playwright: ${error.message}`)
            done(1)
        })
        playwright.on('exit', code => done(code ?? 1))
    })
}

async function run(hasFixtures) {
    if (!args.includes(SKIP_BUILD) && !(await build(hasFixtures))) return 1
    // The build does not let a signal arrive. This does, before a long run starts.
    await setImmediate()
    return isStopped ? 1 : runPlaywright()
}

const hasFixtures = needsFixtures(args, APP_DIR)
let unlink
try {
    // A run of features takes away the links of a stopped run, which would add the fixtures to its app
    if (hasFixtures) unlink = await linkFixtures(APP_DIR)
    else removeFixtureLinks(APP_DIR)
} catch (error) {
    console.error(error.message)
    process.exit(1)
}
try {
    process.exitCode = await run(hasFixtures)
} finally {
    await unlink?.()
}
