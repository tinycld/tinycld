// An empty app directory for a test of a script that takes the lock of the clone.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Removed at the end of `t`. With `isLinked`, packages/ holds the link of a fixture, as a killed run leaves it. */
export function tempApp(t, { isLinked = false } = {}) {
    const scratch = mkdtempSync(join(tmpdir(), 'tinycld-app-'))
    t.after(() => rmSync(scratch, { recursive: true, force: true }))
    const app = join(scratch, 'app')
    mkdirSync(join(app, 'packages'), { recursive: true })
    if (isLinked) {
        mkdirSync(join(app, 'tests/fixtures/packages/notestub'), { recursive: true })
        symlinkSync('../tests/fixtures/packages/notestub', join(app, 'packages/notestub'))
    }
    return app
}
