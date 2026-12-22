import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BOUNDARY =
    /^export \{ AppErrorBoundary as ErrorBoundary \} from '@tinycld\/core\/components\/AppErrorBoundary'$/m

test('each route file exports the error boundary of the app', () => {
    const files = globSync(['app/**/*.tsx', 'packages/*/routes/**/*.tsx'], { cwd: APP_DIR })
        // `prove-imports` makes this one, and removes it
        .filter(file => file !== 'app/import-proof.tsx')
    assert.ok(files.includes('app/_layout.tsx'))
    const without = files.filter(
        file => !BOUNDARY.test(readFileSync(resolve(APP_DIR, file), 'utf8'))
    )
    assert.deepEqual(without, [], 'One shows a view of its own for these, and reports no error')
})
