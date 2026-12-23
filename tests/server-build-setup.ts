import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'

// The directory of the build of the app that the server tests of this run share. It makes no build: the first
// test that needs one does (`packages/core/server/internal/server-build.ts`).
export default function setup(project: TestProject) {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-server-build-'))
    const remove = () => rmSync(directory, { recursive: true, force: true })
    project.provide('serverBuildDir', directory)
    // In watch mode the source can change, so the next run makes a new build
    project.onTestsRerun(() => {
        for (const name of ['claim', 'build', 'failed', 'partial']) {
            rmSync(join(directory, name), { recursive: true, force: true })
        }
    })
    return remove
}
