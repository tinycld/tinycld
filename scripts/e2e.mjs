// The e2e run: one web build, then Playwright, which starts a Ferrobase test server for each worker.
//   pnpm run e2e [files…] [--skip-build] [-- playwright args]
import './node-version.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildEditorPage, CORE_PAGE } from './build-editor-page.mjs'
import { buildApp } from './build-warnings.mjs'
import { takeE2eLock } from './e2e-lock.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import {
    clearFixtures,
    devServerOf,
    linkFixtures,
    needsFixtures,
    unlinkFixtures,
} from './link-fixtures.mjs'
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

// A signal that reaches only this process must still stop the workers and their servers: this process waits for
// Playwright to end them. Playwright takes the second SIGINT of one Ctrl-C as the same one. Before Playwright, the handler
// keeps this process alive until the step ends, which the same Ctrl-C stops, so that the links go away.
let playwright
let isStopped = false
// SIGHUP: the terminal closed
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        isStopped = true
        playwright?.kill(signal)
    })
}

function writeTypes() {
    startProjects(APP_DIR)
    const { status, stderr, error } = spawnSync(FERROBASE, ['types', '--app', '.'], {
        cwd: APP_DIR,
        encoding: 'utf8',
    })
    if (status !== 0) throw new Error(error?.message ?? stderr)
}

let isLinked = false
try {
    const releaseLock = takeE2eLock(APP_DIR)
    // On each way out, also after an error. The lock goes last: until then, another run must not start
    process.on('exit', () => {
        if (isLinked) {
            unlinkFixtures(APP_DIR)
            // The type files name the packages that are there
            writeTypes()
        }
        releaseLock()
    })
    // Also for a run with only specs of a feature, which makes no link
    if (clearFixtures(APP_DIR)) writeTypes()
} catch (error) {
    console.error(error.message)
    process.exit(1)
}

if (needsFixtures(playwrightArgs)) {
    const dev = devServerOf(APP_DIR)
    if (dev !== undefined) {
        console.error(
            `The process ${dev} is \`ferrobase dev\` on this app. Stop it, or use another lane directory: the run puts packages of the tests in packages/, and the database of \`dev\` would keep them.`
        )
        process.exit(1)
    }
    isLinked = true
    linkFixtures(APP_DIR)
    writeTypes()
}

if (!args.includes(SKIP_BUILD)) {
    await buildEditorPage(CORE_PAGE)
    const { status, output } = buildApp(APP_DIR)
    if (status === 'failed') {
        console.error(output)
        process.exit(1)
    }
}

// The handler of a signal that came during the build runs only now
await new Promise(resolve => {
    setImmediate(resolve)
})
if (isStopped) process.exit(1)

playwright = spawn(join(APP_DIR, 'node_modules/.bin/playwright'), ['test', ...playwrightArgs], {
    cwd: APP_DIR,
    stdio: 'inherit',
    env: { ...process.env, FERROBASE_BIN: FERROBASE },
})

playwright.on('error', error => {
    console.error(`cannot run Playwright: ${error.message}`)
    process.exitCode = 1
})
playwright.on('exit', code => {
    process.exitCode = code ?? 1
})
