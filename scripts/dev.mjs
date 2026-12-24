// The dev server of this app, with its process id in a file: the e2e run reads it, and does not link the fixture
// packages while the server runs.
//   pnpm run dev [arguments of `ferrobase dev`]
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_PID_FILE, devProblem, linkedFixtures } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')

/** Why the server must not start now. */
function startProblem() {
    const [link] = linkedFixtures(APP_DIR)
    if (link) {
        return `packages/${link} is a link to a fixture package: an e2e run uses it, or one stopped. With no run, delete the link.`
    }
    // Two servers would share one pid file, and the first end would remove it
    return pinProblem(APP_DIR) ?? devProblem(APP_DIR)
}

const problem = startProblem()
if (problem) {
    console.error(problem)
    process.exit(1)
}

const args = process.argv.slice(2).filter(arg => arg !== '--')
const defaults = [
    ['--app', '.'],
    ['--data', '../data'],
].filter(([flag]) => !args.some(arg => arg === flag || arg.startsWith(`${flag}=`)))

const server = spawn(FERROBASE, ['dev', ...defaults.flat(), ...args], {
    cwd: APP_DIR,
    stdio: 'inherit',
})
const pidFile = join(APP_DIR, DEV_PID_FILE)
if (server.pid !== undefined) {
    mkdirSync(dirname(pidFile), { recursive: true })
    writeFileSync(pidFile, `${server.pid}\n`)
}

// The server must stop before this process does, so that no file says it is gone while it runs
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.kill(signal))
}
server.on('error', error => {
    console.error(`cannot run ferrobase: ${error.message}`)
    process.exitCode = 1
})
server.on('exit', code => {
    rmSync(pidFile, { force: true })
    process.exitCode = code ?? 1
})
