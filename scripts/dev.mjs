// The dev server of this app, with its process id in a file: the e2e run reads it, and does not link the fixture
// packages while the server runs.
//   pnpm run dev [arguments of `ferrobase dev`]
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_PID_FILE, devProblem, linksProblem } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')

/** Why the server must not start now. Two servers would share one pid file, and the first end would remove it. */
function startProblem() {
    return linksProblem(APP_DIR) ?? pinProblem(APP_DIR) ?? devProblem(APP_DIR)
}

/** The exit code of this command, from the one of the server. A stop that the user asked for is not a failure. */
export function exitCodeOf(code, { wasStopped }) {
    return wasStopped ? 0 : (code ?? 1)
}

function main() {
    const problem = startProblem()
    if (problem) {
        console.error(problem)
        process.exitCode = 1
        return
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
    let wasStopped = false
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => {
            wasStopped = true
            server.kill(signal)
        })
    }
    server.on('error', error => {
        console.error(`cannot run ferrobase: ${error.message}`)
        process.exitCode = 1
    })
    server.on('exit', code => {
        rmSync(pidFile, { force: true })
        process.exitCode = exitCodeOf(code, { wasStopped })
    })
}

if (import.meta.main) main()
