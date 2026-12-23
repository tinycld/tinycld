import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'

// A signal to the main process alone does not reach the build of a worker
function stopBuild(directory: string) {
    try {
        const pid = Number(readFileSync(join(directory, 'build-pid'), 'utf8'))
        // 0 is the process group of the caller
        if (pid > 0) process.kill(pid)
    } catch {
        // No build runs
    }
}

// The directory of the build of the app that the server tests of this run share. It makes no build: the first
// test that needs one does (`packages/core/server/internal/server-build.ts`).
export default function setup(project: TestProject) {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-server-build-'))
    const remove = () => {
        stopBuild(directory)
        rmSync(directory, { recursive: true, force: true })
    }
    project.provide('serverBuildDir', directory)
    // In watch mode the source can change, so the next run makes a new build
    project.onTestsRerun(() => {
        for (const name of ['claim', 'build', 'failed', 'partial']) {
            rmSync(join(directory, name), { recursive: true, force: true })
        }
    })
    // At an interrupt, Vitest calls `process.exit()` and runs no teardown
    process.once('exit', remove)
    return () => {
        process.off('exit', remove)
        remove()
    }
}
