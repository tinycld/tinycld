// The dev server of this app, with its process id in a file: the e2e run reads it, and does not link the fixture
// packages while the server runs.
//   pnpm run dev [arguments of `ferrobase dev`]
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { takeLock } from './clone-lock.mjs'
import { DEV_PID_FILE, devProblem, linksProblem } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { outDirsOf } from './out-dirs.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')

/** Why the server must not start now. Two servers would share one pid file, and the first end would remove it. */
function startProblem(appDir) {
    return linksProblem(appDir) ?? pinProblem(appDir) ?? devProblem(appDir)
}

/** The exit code of this command, from the one of the server. A stop that the user asked for is not a failure. */
export function exitCodeOf(code, { wasStopped }) {
    return wasStopped ? 0 : (code ?? 1)
}

/**
 * Starts the server and writes its pid file. It holds the lock of the clone from the check to the file: an e2e run
 * could else link the fixtures in between. After that, the pid file stops the link.
 */
export function startServer(appDir, { problemOf = startProblem, spawnServer }) {
    const release = takeLock(appDir)
    try {
        const problem = problemOf(appDir)
        if (problem) throw new Error(problem)
        const server = spawnServer()
        if (server.pid !== undefined) {
            const pidFile = join(appDir, DEV_PID_FILE)
            mkdirSync(dirname(pidFile), { recursive: true })
            writeFileSync(pidFile, `${server.pid}\n`)
        }
        return server
    } finally {
        release()
    }
}

function spawnDev() {
    const args = process.argv.slice(2).filter(arg => arg !== '--')
    const defaults = [
        ['--app', '.'],
        ['--data', outDirsOf(APP_DIR).data],
    ].filter(([flag]) => !args.some(arg => arg === flag || arg.startsWith(`${flag}=`)))

    return spawn(FERROBASE, ['dev', ...defaults.flat(), ...args], {
        cwd: APP_DIR,
        stdio: 'inherit',
    })
}

function main() {
    const server = startServer(APP_DIR, { spawnServer: spawnDev })
    const pidFile = join(APP_DIR, DEV_PID_FILE)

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

if (import.meta.main) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
