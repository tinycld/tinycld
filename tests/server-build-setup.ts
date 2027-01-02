import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { TestProject } from 'vitest/node'
import { makeFeatureApp } from '../packages/core/server/internal/scratch-app'

const root = resolve(import.meta.dirname, '..')

/**
 * The app of the server tests of core. A feature in packages/ adds rows to the seed, and form hosts, triggers and
 * storage to the server, so a test of core would judge what is installed. With a feature there, the app is a copy with
 * core only.
 */
function coreApp(): { dir: string; remove: () => void } {
    const hasFeature = readdirSync(join(root, 'packages')).some(
        name => name !== 'core' && !name.startsWith('.')
    )
    return hasFeature ? makeFeatureApp() : { dir: root, remove: () => {} }
}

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
    let core = coreApp()
    const remove = () => {
        stopBuild(directory)
        stopBuild(join(directory, 'all'))
        rmSync(directory, { recursive: true, force: true })
        core.remove()
    }
    project.provide('serverBuildDir', directory)
    project.provide('coreAppDir', core.dir)
    // In watch mode the source can change, so the next run makes a new copy and new builds
    project.onTestsRerun(() => {
        for (const name of ['claim', 'build', 'failed', 'partial', 'all']) {
            rmSync(join(directory, name), { recursive: true, force: true })
        }
        core.remove()
        core = coreApp()
        project.provide('coreAppDir', core.dir)
    })
    // At an interrupt, Vitest calls `process.exit()` and runs no teardown
    process.once('exit', remove)
    return () => {
        process.off('exit', remove)
        remove()
    }
}
