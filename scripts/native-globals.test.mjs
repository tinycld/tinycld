import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { nativeProblems } from './native-globals.mjs'

const dirs = []
after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function appOf(files) {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-native-globals-'))
    dirs.push(dir)
    const all = {
        'tsconfig.json': JSON.stringify({
            compilerOptions: {
                strict: true,
                module: 'Preserve',
                moduleResolution: 'Bundler',
                lib: ['dom', 'esnext'],
                types: [],
            },
        }),
        'platform.d.ts':
            "declare const Platform: { OS: 'web' | 'ios' | 'android'; select<T>(of: { web?: T; default?: T }): T }\n",
        ...files,
    }
    for (const [file, content] of Object.entries(all)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(join(dir, file), content)
    }
    return dir
}

const BOX = 'packages/box/client'

test('a guard of the code does not protect a DOM call', () => {
    const app = appOf({
        [`${BOX}/marquee.ts`]: `export function listen(element: unknown) {
    if (typeof HTMLElement === 'undefined' || !(element instanceof HTMLElement)) return
    element.addEventListener('pointerdown', () => {})
}
`,
    })
    assert.deepEqual(nativeProblems(app), [
        `${BOX}/marquee.ts:2: HTMLElement`,
        `${BOX}/marquee.ts:3: HTMLElement.addEventListener()`,
    ])
})

test('the globals of a browser are a fault', () => {
    const app = appOf({
        [`${BOX}/globals.ts`]: `export function read(anchor: Element) {
    document.title = 'a'
    window.addEventListener('resize', () => {})
    localStorage.clear()
    navigator.clipboard.writeText('a')
    new ResizeObserver(() => {})
    window.matchMedia('print')
    anchor.getBoundingClientRect()
    crypto.subtle.digest('SHA-256', new Uint8Array())
    globalThis.localStorage.clear()
    return { window }
}
`,
    })
    assert.deepEqual(
        nativeProblems(app).map(problem => problem.slice(`${BOX}/globals.ts:`.length)),
        [
            '2: document',
            '3: window.addEventListener',
            '4: localStorage',
            '5: navigator.clipboard',
            '6: ResizeObserver',
            '7: window.matchMedia',
            '8: Element.getBoundingClientRect()',
            '9: crypto.subtle',
            '10: globalThis.localStorage',
            '11: window',
        ]
    )
})

test('the globals of the app on a phone are no fault', () => {
    const app = appOf({
        [`${BOX}/good.ts`]: `export async function read(signal: AbortSignal, event: KeyboardEvent) {
    signal.addEventListener('abort', () => {})
    const socket = new WebSocket(new URL('wss://a.example'))
    socket.addEventListener('open', () => {})
    event.preventDefault()
    crypto.getRandomValues(new Uint8Array(4))
    window.setTimeout(() => {}, 1)
    const response = await fetch('https://a.example', { signal })
    await response.json()
    const product = navigator.product
    return [typeof document, typeof window.matchMedia, product, atob('')]
}
`,
    })
    assert.deepEqual(nativeProblems(app), [])
})

test('a web branch of Platform is no fault, also through a const of another file', () => {
    const app = appOf({
        [`${BOX}/is-web.ts`]: "export const isWeb = Platform.OS === 'web'\n",
        [`${BOX}/branches.ts`]: `import { isWeb } from './is-web'

export function run(flag: boolean) {
    if (Platform.OS === 'web') document.title = 'a'
    if (isWeb && flag) document.title = 'b'
    const title = !isWeb ? '' : document.title
    const other = Platform.select({ web: document.title, default: title })
    if (!isWeb || flag) return other
    return () => document.title
}

export function native() {
    if (Platform.OS === 'web') return
    document.title = 'a'
}

export function either(flag: boolean) {
    if (isWeb || flag) document.title = 'a'
}
`,
    })
    assert.deepEqual(nativeProblems(app), [
        `${BOX}/branches.ts:14: document`,
        `${BOX}/branches.ts:18: document`,
    ])
})

test('only the files that the native bundle holds', () => {
    const dom = 'export const title = () => document.title\n'
    const app = appOf({
        'app/index.tsx': `import { title } from '../${BOX}/split'
export default title
`,
        'app/print.web.tsx': `import { title } from '../${BOX}/behind-web'
export default title
`,
        [`${BOX}/split.ts`]: dom,
        [`${BOX}/split.native.ts`]: 'export const title = () => ""\n',
        [`${BOX}/split.web.ts`]: dom,
        [`${BOX}/behind-web.ts`]: "export { title } from './deeper'\n",
        [`${BOX}/deeper.ts`]: dom,
        [`${BOX}/editor-page/entry.ts`]: "import './page-code'\ndocument.title = 'a'\n",
        [`${BOX}/editor-page/page-code.ts`]: dom,
        [`${BOX}/android-only.android.ts`]: dom,
        [`${BOX}/android-only.ts`]: 'export const title = () => ""\n',
        // A fixture package of the tests keeps its generated file after a run of `check`
        'tests/fixtures/packages/stub/ferrobase-slots.ts': "import './step'\n",
        'tests/fixtures/packages/stub/step.ts': dom,
        'packages/box/server/index.ts': dom,
        [`${BOX}/split.test.ts`]: "import './test-kit'\n",
        [`${BOX}/test-kit.ts`]: dom,
    })
    assert.deepEqual(nativeProblems(app), [`${BOX}/android-only.android.ts:1: document`])
})

test('a run of one package reports only its files', () => {
    const dom = 'export const title = () => document.title\n'
    const app = appOf({ [`${BOX}/a.ts`]: dom, 'packages/other/client/a.ts': dom })
    assert.deepEqual(nativeProblems(app, ['box']), [`${BOX}/a.ts:1: document`])
    assert.throws(() => nativeProblems(app, ['absent']), /no native file/)
})
