import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BOUNDARY =
    /^export \{ AppErrorBoundary as ErrorBoundary \} from '@tinycld\/core\/components\/AppErrorBoundary'$/m

const ROOT_LAYOUT = 'app/_layout.tsx'
const read = file => readFileSync(resolve(APP_DIR, file), 'utf8')

test('each route file exports the error boundary of the app', () => {
    const files = globSync(['app/**/*.tsx', 'packages/*/routes/**/*.tsx'], { cwd: APP_DIR })
        // `prove-imports` makes this one, and removes it
        .filter(file => file !== 'app/import-proof.tsx' && file !== ROOT_LAYOUT)
    assert.ok(files.includes('app/index.tsx'))
    const without = files.filter(file => !BOUNDARY.test(read(file)))
    assert.deepEqual(without, [], 'One shows a view of its own for these, and reports no error')
})

test('the root layout has the boundary as a component, because One uses no export of it', () => {
    const source = read(ROOT_LAYOUT)
    // Inside the navigator: outside it, an error would unmount the navigator, which then loses the address
    assert.match(source, /<Navigator>\s*<RootErrorBoundary view=\{FrameErrorView\}>\s*<Page \/>/)
    assert.doesNotMatch(source, /as ErrorBoundary/)
})
