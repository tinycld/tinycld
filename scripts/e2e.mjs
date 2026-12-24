// The e2e run: one web build, then Playwright, which starts a Ferrobase test server for each worker.
//   pnpm run e2e [files…] [--skip-build] [-- playwright args]
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildEditorPage, CORE_PAGE } from './build-editor-page.mjs'
import { buildApp } from './build-warnings.mjs'
import { copyPdfAssets } from './copy-pdf-assets.mjs'
import { pinProblem } from './get-ferrobase.mjs'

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

if (!args.includes(SKIP_BUILD)) {
    await buildEditorPage(CORE_PAGE)
    copyPdfAssets()
    const { status, output } = buildApp(APP_DIR)
    if (status === 'failed') {
        console.error(output)
        process.exit(1)
    }
}

const playwright = spawn(
    join(APP_DIR, 'node_modules/.bin/playwright'),
    ['test', ...playwrightArgs],
    { cwd: APP_DIR, stdio: 'inherit', env: { ...process.env, FERROBASE_BIN: FERROBASE } }
)

// A signal that reaches only this process must still stop the workers and their servers: this process waits for
// Playwright to end them. Playwright takes the second SIGINT of one Ctrl-C as the same one.
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => playwright.kill(signal))
}

playwright.on('error', error => {
    console.error(`cannot run Playwright: ${error.message}`)
    process.exitCode = 1
})
playwright.on('exit', code => {
    process.exitCode = code ?? 1
})
