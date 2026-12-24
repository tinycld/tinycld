// The dev server of this app, with its process id in a file: the e2e run reads it, and does not link the fixture
// packages while the server runs. Beside it, the pages of the native text editors are built after each change.
//   pnpm run dev [arguments of `ferrobase dev`]
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchEditorPages } from './build-editor-page.mjs'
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

const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * The exit code of this command, from the one of the server or the signal that ended it. A stop that the user asked for
 * is not a failure. After Ctrl+C, the end of the server can arrive here before the signal does.
 */
export function exitCodeOf(code, { wasStopped, signal }) {
    return wasStopped || STOPS.includes(signal) ? 0 : (code ?? 1)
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

export function main(appDir = APP_DIR, { problemOf, spawnServer = spawnDev } = {}) {
    const server = startServer(appDir, { problemOf, spawnServer })
    const pidFile = join(appDir, DEV_PID_FILE)
    // After a crash of this process, the server would stay
    process.on('exit', () => server.kill())
    // The server sees each change from its start, so a page that is written during its first build is not lost
    const pages = watchEditorPages(appDir)

    // The server must stop before this process does, so that no file says it is gone while it runs
    let wasStopped = false
    for (const signal of STOPS) {
        process.on(signal, () => {
            wasStopped = true
            server.kill(signal)
        })
    }
    server.on('error', error => {
        console.error(`cannot run ferrobase: ${error.message}`)
        process.exitCode = 1
        // This process ends only without the watch
        pages.stop()
    })
    server.on('exit', (code, signal) => {
        rmSync(pidFile, { force: true })
        process.exitCode = exitCodeOf(code, { wasStopped, signal })
        pages.stop()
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
