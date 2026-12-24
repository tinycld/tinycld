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
        const server = spawnServer(optionsIn(appDir))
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

/**
 * What the server gets for a signal to this process. `ferrobase dev` does not stop at SIGHUP, which is the end of the
 * terminal.
 */
const STOPS = { SIGINT: 'SIGINT', SIGTERM: 'SIGTERM', SIGHUP: 'SIGTERM' }

/**
 * The server has a process group of its own. In the group of this process, Ctrl+C gives it one signal from the terminal
 * and one from here, and at the second one it ends with no stop in order. It reads no input.
 */
const optionsIn = appDir => ({
    cwd: appDir,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
})

/**
 * A crash or a kill of this process does not reach the group of the server. So a small process waits for the end of
 * this one, which closes its input, and then stops the server.
 */
function stopWithThisProcess(server) {
    const script = 'cat > /dev/null; kill "$1" 2> /dev/null'
    const guard = spawn('/bin/sh', ['-c', script, 'dev-guard', String(server.pid)], {
        stdio: ['pipe', 'ignore', 'ignore'],
        detached: true,
    })
    guard.unref()
    guard.stdin.unref()
    return guard
}

function spawnDev(options) {
    const args = process.argv.slice(2).filter(arg => arg !== '--')
    const defaults = [
        ['--app', '.'],
        ['--data', outDirsOf(APP_DIR).data],
    ].filter(([flag]) => !args.some(arg => arg === flag || arg.startsWith(`${flag}=`)))

    return spawn(FERROBASE, ['dev', ...defaults.flat(), ...args], options)
}

export function main(appDir = APP_DIR, { problemOf, spawnServer = spawnDev } = {}) {
    const server = startServer(appDir, { problemOf, spawnServer })
    const pidFile = join(appDir, DEV_PID_FILE)
    const guard = server.pid === undefined ? undefined : stopWithThisProcess(server)
    // The server sees each change from its start, so a page that is written during its first build is not lost
    const pages = watchEditorPages(appDir)

    // The server must stop before this process does, so that no file says it is gone while it runs
    let wasStopped = false
    for (const [signal, given] of Object.entries(STOPS)) {
        process.on(signal, () => {
            wasStopped = true
            // Ctrl+C also ends esbuild, and the watch must not report that
            pages.stop()
            server.kill(given)
        })
    }
    server.on('error', error => {
        console.error(`cannot run ferrobase: ${error.message}`)
        process.exitCode = 1
        // This process ends only without the watch
        pages.stop()
    })
    server.on('exit', code => {
        // The process id of the server is free now, and another process can get it
        guard?.kill('SIGKILL')
        rmSync(pidFile, { force: true })
        process.exitCode = exitCodeOf(code, { wasStopped })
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
