import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { coreOutcome, sourcesOf } from './one-core.mjs'

const AUTH = 'packages/core/client/lib/auth.ts'
const OTHER = 'packages/core/client/lib/errors.ts'

test('one copy of each module is ok', () => {
    const outputs = [
        { file: 'assets/a.js', sources: [AUTH, 'app/index.tsx'] },
        { file: 'assets/b.js', sources: [OTHER, 'node_modules/one/dist/esm/index.mjs'] },
    ]
    assert.deepEqual(coreOutcome(outputs), { status: 'ok' })
})

test('a module that comes through the link in node_modules fails', () => {
    const outputs = [
        { file: 'a.js', sources: [AUTH, 'node_modules/@tinycld/core/client/lib/errors.ts'] },
        { file: 'b.js', sources: ['../app/node_modules/@tinycld/core/client/lib/auth.ts'] },
    ]
    const { status, output } = coreOutcome(outputs)
    assert.equal(status, 'failed')
    assert.match(output, /node_modules\/@tinycld\/core\/client\/lib\/errors\.ts is in a\.js/)
    assert.match(output, /node_modules\/@tinycld\/core\/client\/lib\/auth\.ts is in b\.js/)
})

test('a module that is in the output twice fails, in two files or in one', () => {
    const inTwo = [
        { file: 'a.js', sources: [AUTH] },
        { file: 'b.js', sources: [AUTH] },
    ]
    assert.deepEqual(coreOutcome(inTwo), {
        status: 'failed',
        output: `${AUTH} is 2 times in: a.js, b.js`,
    })
    const inOne = [{ file: 'a.js', sources: [`${AUTH}?copy`, `../${AUTH}`] }]
    assert.match(coreOutcome(inOne).output, /is 2 times in: a\.js, a\.js/)
})

test('one copy of a package with a state of its own is ok', () => {
    const outputs = [
        {
            file: 'a.js',
            sources: [
                AUTH,
                'node_modules/zustand/esm/react.mjs',
                'node_modules/zustand/esm/react/shallow.mjs',
                'node_modules/zustand/esm/vanilla/shallow.mjs',
                'node_modules/@tanstack/react-query/build/modern/useQuery.js',
                'node_modules/@tanstack/react-query-persist-client/build/modern/useQuery.js',
            ],
        },
    ]
    assert.deepEqual(coreOutcome(outputs), { status: 'ok' })
})

test('two copies of a package with a state of its own fail, also two builds of one copy', () => {
    const twoDirectories = [
        { file: 'a.js', sources: [AUTH, 'node_modules/zustand/esm/vanilla.mjs'] },
        { file: 'b.js', sources: ['../lib/node_modules/zustand/esm/vanilla.mjs'] },
    ]
    assert.deepEqual(coreOutcome(twoDirectories), {
        status: 'failed',
        output: 'zustand: vanilla is 2 times in: a.js, b.js',
    })
    const twoBuilds = [
        {
            file: 'a.js',
            sources: [
                AUTH,
                'node_modules/@tanstack/react-query/build/modern/useQuery.js',
                'node_modules/@tanstack/react-query/build/modern/useQuery.cjs',
            ],
        },
    ]
    assert.deepEqual(coreOutcome(twoBuilds), {
        status: 'failed',
        output: '@tanstack/react-query: useQuery is 2 times in: a.js, a.js',
    })
})

test('two copies of a navigation package fail', () => {
    for (const name of ['native', 'core', 'elements', 'native-stack', 'bottom-tabs']) {
        const module = `node_modules/@react-navigation/${name}/lib/module/context.js`
        const outputs = [
            { file: 'a.js', sources: [AUTH, module] },
            { file: 'b.js', sources: [`../../${module}`] },
        ]
        assert.deepEqual(coreOutcome(outputs), {
            status: 'failed',
            output: `@react-navigation/${name}: lib/module/context is 2 times in: a.js, b.js`,
        })
    }
})

test('one copy of Yjs and its libraries is ok', () => {
    const outputs = [
        {
            file: 'a.js',
            sources: [
                AUTH,
                'node_modules/yjs/dist/yjs.mjs',
                'node_modules/y-protocols/sync.js',
                'node_modules/y-protocols/awareness.js',
                'node_modules/lib0/encoding.js',
                'node_modules/lib0/dist/webcrypto.cjs',
                'node_modules/@tiptap/y-tiptap/dist/y-tiptap.js',
                'packages/core/client/internal/editor-page/page.generated.ts',
            ],
        },
    ]
    assert.deepEqual(coreOutcome(outputs), { status: 'ok' })
})

test('two builds of Yjs or of its libraries fail', () => {
    const cases = [
        ['yjs', 'dist/yjs.mjs', 'dist/yjs.cjs', 'yjs'],
        ['yjs', 'dist/yjs.mjs', 'src/index.js', 'yjs'],
        ['y-protocols', 'awareness.js', 'dist/awareness.cjs', 'awareness'],
        ['lib0', 'encoding.js', 'dist/encoding.cjs', 'encoding'],
        ['lib0', 'encoding.js', 'dist/encoding-1a745c43.cjs', 'encoding'],
        ['lib0', 'crypto/jwt.js', 'dist/jwt.cjs', 'jwt'],
    ]
    for (const [name, one, other, module] of cases) {
        const sources = [AUTH, `node_modules/${name}/${one}`, `node_modules/${name}/${other}`]
        assert.deepEqual(coreOutcome([{ file: 'a.js', sources }]), {
            status: 'failed',
            output: `${name}: ${module} is 2 times in: a.js, a.js`,
        })
    }
})

test('a second directory of Yjs fails', () => {
    const module = 'node_modules/yjs/dist/yjs.mjs'
    const outputs = [
        { file: 'a.js', sources: [AUTH, module] },
        { file: 'b.js', sources: [`../ferrobase/client/${module}`] },
    ]
    assert.deepEqual(coreOutcome(outputs), {
        status: 'failed',
        output: 'yjs: yjs is 2 times in: a.js, b.js',
    })
})

test('maps with no module of core fail', () => {
    for (const outputs of [[], [{ file: 'a.js', sources: ['app/index.tsx'] }]]) {
        assert.deepEqual(coreOutcome(outputs), {
            status: 'failed',
            output: 'no module of packages/core/ is in the source maps',
        })
    }
})

test('the sources come from the map of each script, and not from a style map', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-one-core-'))
    try {
        mkdirSync(join(dir, 'assets'))
        writeFileSync(join(dir, 'assets/a.js.map'), JSON.stringify({ sources: [AUTH] }))
        writeFileSync(join(dir, 'assets/a.css.map'), JSON.stringify({ sources: ['global.css'] }))
        assert.deepEqual(sourcesOf(dir), [{ file: 'assets/a.js', sources: [AUTH] }])
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})
