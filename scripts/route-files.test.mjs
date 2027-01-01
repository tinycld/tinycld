import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BOUNDARY =
    /^export \{ AppErrorBoundary as ErrorBoundary \} from '@tinycld\/core\/client\/components\/AppErrorBoundary'$/m

const ROOT_LAYOUT = 'app/_layout.tsx'
const PAGES = 'packages/core/client/internal/components/pages'
const read = file => readFileSync(resolve(APP_DIR, file), 'utf8')

test('each route file exports the error boundary of the app', () => {
    // The fixture packages are in packages/ only while the e2e run lasts, so their own directory is read
    const routes = [
        'app/**/*.tsx',
        'packages/*/routes/**/*.tsx',
        'packages/*/public-routes/**/*.tsx',
        'tests/fixtures/packages/*/routes/**/*.tsx',
        'tests/fixtures/packages/*/public-routes/**/*.tsx',
    ]
    const files = globSync(routes, { cwd: APP_DIR })
        // `prove-imports` makes this one, and removes it
        .filter(file => file !== 'app/import-proof.tsx' && file !== ROOT_LAYOUT)
    assert.ok(files.includes('app/index.tsx'))
    const without = files.filter(file => !BOUNDARY.test(read(file)))
    assert.deepEqual(without, [], 'One shows a view of its own for these, and reports no error')
})

test('the root layout has the boundary as a component, because One uses no export of it', () => {
    // Inside the navigator: outside it, an error would unmount the navigator, which then loses the address
    assert.match(read(`${PAGES}/RootPages.tsx`), /<Navigator>\s*<FrameErrorBoundary>\s*<Page \/>/)
    assert.match(read(`${PAGES}/RootPages.native.tsx`), /<FrameErrorBoundary>\{page\}</)
    assert.doesNotMatch(read(ROOT_LAYOUT), /as ErrorBoundary/)
})

test('the root layout has the navigator in the part that hides behind an overlay', () => {
    // `front-layer.test.ts` tests the part itself, in an app without the root layout
    assert.match(read(ROOT_LAYOUT), /<FrameLayer>\s*<RootPages \/>\s*<\/FrameLayer>/)
})

test('the root stack of a phone has one screen for the signed-in pages', () => {
    // `signed-in-pages-router.test.ts` tests what the router does
    assert.match(read(`${PAGES}/RootPages.native.tsx`), /router=\{signedInPagesRouter\}/)
})

test('the late link of the root layout is in no boundary', () => {
    const source = read(ROOT_LAYOUT)
    assert.equal(source.split('<LateLink />').length, 2)
    const [before] = source.split('<LateLink />')
    const count = pattern => before.match(pattern)?.length ?? 0
    // An error would unmount it, and the app takes that as the end of the root
    assert.ok(source.includes('<RootErrorBoundary'))
    assert.equal(count(/<\w*ErrorBoundary\b/g), count(/<\/\w*ErrorBoundary>/g))
})
