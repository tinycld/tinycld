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
    // A dictionary is an object that the code makes
    const init: RequestInit = {}
    init.signal = signal
    const { headers } = init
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
    })
    assert.deepEqual(nativeProblems(app), [`${BOX}/android-only.android.ts:1: document`])
})

const DOM_MODULE = 'export const title = () => document.title\n'

test('a test, a fixture or a type import does not take a file out of the app', () => {
    const app = appOf({
        [`${BOX}/by-test.ts`]: DOM_MODULE,
        [`${BOX}/by-test.test.ts`]: "import './by-test'\n",
        [`${BOX}/by-fixture.ts`]: DOM_MODULE,
        'tests/fixtures/packages/stub/step.ts': `import '../../../../${BOX}/by-fixture'\n`,
        [`${BOX}/by-type.ts`]: `export type Title = string\n${DOM_MODULE}`,
        [`${BOX}/type-user.ts`]:
            "import type { Title } from './by-type'\nexport const a: Title = ''\n",
        [`${BOX}/by-web.ts`]: DOM_MODULE,
        [`${BOX}/web-user.web.ts`]: "import './by-web'\n",
        // A helper of the tests with no `.test` in its name
        [`${BOX}/kit.ts`]: "import { expect } from 'vitest'\nimport './by-kit'\nexpect(document)\n",
        [`${BOX}/by-kit.ts`]: DOM_MODULE,
        [`${BOX}/cycle-a.ts`]: `import './cycle-b'\n${DOM_MODULE}`,
        [`${BOX}/cycle-b.ts`]: "import './cycle-a'\n",
    })
    assert.deepEqual(nativeProblems(app), [
        `${BOX}/by-fixture.ts:1: document`,
        `${BOX}/by-test.ts:1: document`,
        `${BOX}/by-type.ts:2: document`,
        `${BOX}/cycle-a.ts:2: document`,
    ])
})

test('a file that only a file of the web imports is not native, through each step', () => {
    const app = appOf({
        'app/index.tsx': 'export default 1\n',
        [`${BOX}/a.web.ts`]: "import './b'\n",
        [`${BOX}/b.ts`]: "import './c'\n",
        [`${BOX}/c.ts`]: DOM_MODULE,
    })
    assert.deepEqual(nativeProblems(app), [])
})

test('a read, a write, a reference and a destructure of a DOM member are faults', () => {
    const app = appOf({
        [`${BOX}/members.ts`]: `export function use(el: HTMLElement, signal: AbortSignal, event: Event) {
    const color = el.style.color
    el.scrollTop = 0
    const focus = el.focus
    const { dataset, id: name } = el
    el.title += 'a'
    return [color, focus, dataset, name, signal.aborted, event.type]
}
export function param({ tagName }: Element) {
    return tagName
}
`,
    })
    assert.deepEqual(
        nativeProblems(app).map(problem => problem.slice(`${BOX}/members.ts:`.length)),
        [
            '2: ElementCSSInlineStyle.style',
            '3: Element.scrollTop',
            '4: HTMLOrSVGElement.focus',
            '5: HTMLOrSVGElement.dataset',
            '5: Element.id',
            '6: HTMLElement.title',
            '9: Element.tagName',
        ]
    )
})

test('a member of a mixin of a DOM interface is a fault', () => {
    const app = appOf({
        [`${BOX}/mixins.ts`]: `export function use(el: HTMLElement, button: HTMLButtonElement) {
    el.role = 'menu'
    const label = el.ariaLabel
    return [label, button.popoverTargetAction]
}
`,
    })
    assert.deepEqual(
        nativeProblems(app).map(problem => problem.slice(`${BOX}/mixins.ts:`.length)),
        [
            '2: ARIAMixin.role',
            '3: ARIAMixin.ariaLabel',
            '4: PopoverTargetAttributes.popoverTargetAction',
        ]
    )
})

test('a route of app is a start, also when a file of the web imports it', () => {
    const app = appOf({
        'app/route.tsx': DOM_MODULE,
        'app/print.web.tsx': "import './route'\n",
    })
    assert.deepEqual(nativeProblems(app), ['app/route.tsx:1: document'])
})

test('a type by name from a tool of the tests does not make a file a helper of the tests', () => {
    const app = appOf({
        [`${BOX}/mocks.ts`]: `import { type Mock } from 'vitest'\nexport type A = Mock\n${DOM_MODULE}`,
    })
    assert.deepEqual(nativeProblems(app), [`${BOX}/mocks.ts:3: document`])
})

test('the check knows OS of Platform, and an exit for each system of a phone', () => {
    const app = appOf({
        [`${BOX}/os.ts`]: `const { OS } = Platform

export function destructured() {
    if (OS === 'web') document.title = 'a'
    if (OS !== 'web') return
    document.title = 'b'
}

export function both() {
    if (Platform.OS === 'ios' || Platform.OS === 'android') return
    document.title = 'c'
}

export function one() {
    if (Platform.OS === 'ios') return
    document.title = 'd'
}
`,
    })
    assert.deepEqual(nativeProblems(app), [`${BOX}/os.ts:16: document`])
})

test('a run of one package reports only its files', () => {
    const dom = 'export const title = () => document.title\n'
    const app = appOf({ [`${BOX}/a.ts`]: dom, 'packages/other/client/a.ts': dom })
    assert.deepEqual(nativeProblems(app, ['box']), [`${BOX}/a.ts:1: document`])
    assert.throws(() => nativeProblems(app, ['absent']), /no native file/)
})
