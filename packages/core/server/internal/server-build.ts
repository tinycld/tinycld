// One build of the app for a run of Vitest. Without `prebuilt`, each start of a test server builds the whole app,
// which takes seconds of several cores. The first test file that needs a server builds, and the others wait.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { inject } from 'vitest'

declare module 'vitest' {
    export interface ProvidedContext {
        /** An empty directory of this run, from `tests/server-build-setup.ts`. */
        serverBuildDir: string
        /** The root of the app of the server tests of core, which has no package but core. */
        coreAppDir: string
    }
}

/**
 * The build of `app` in `directory`, the `prebuilt` of a test server. It makes the build when no other caller does.
 * `app` is by default the app of the tests of core.
 */
export async function serverBuild(
    directory: string,
    binary: string,
    app = inject('coreAppDir')
): Promise<string> {
    const claim = join(directory, 'claim')
    const built = join(directory, 'build')
    const failed = join(directory, 'failed')
    const done = () => existsSync(built) || existsSync(failed)

    if (claimBuild(claim)) await publishBuild(directory, { app, binary }, built, failed)
    while (!done()) {
        const owner = Number(readFileSync(claim, 'utf8'))
        // The build can end between the two checks
        if (owner && !isRunning(owner) && !done()) {
            throw new Error(`process ${owner} ended before the build of the app was complete`)
        }
        await delay(100)
    }
    if (existsSync(failed)) throw new Error(readFileSync(failed, 'utf8'))
    return built
}

// `wx` makes the file only when it is not there, so one caller of all processes gets the claim
function claimBuild(claim: string): boolean {
    try {
        writeFileSync(claim, String(process.pid), { flag: 'wx' })
        return true
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
        throw error
    }
}

function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

// Each result gets its name with a rename, so a waiter never reads a part of it. A failure goes to the waiters
// too. When even that write throws, the caller gets the error, and the waiters see the end of its process.
async function publishBuild(
    directory: string,
    server: { app: string; binary: string },
    built: string,
    failed: string
) {
    const partial = join(directory, 'partial')
    try {
        await build(directory, server, partial)
        renameSync(partial, built)
    } catch (error) {
        const text = join(directory, 'failed-text')
        writeFileSync(text, `the build of the app failed\n${(error as Error).message}`)
        renameSync(text, failed)
    }
}

function build(
    directory: string,
    { app, binary }: { app: string; binary: string },
    out: string
): Promise<void> {
    // Not minified, as the build that a test server makes itself
    const args = ['build', '--app', app, '--out', out, '--no-minify']
    const pid = join(directory, 'build-pid')
    return new Promise((done, fail) => {
        const child = execFile(binary, args, { maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
            rmSync(pid, { force: true })
            if (error) fail(new Error(`${error.message}\n${stdout}`))
            else done()
        })
        // For the end of the run: a build that lives longer than the run makes the directory again
        writeFileSync(pid, String(child.pid))
    })
}
