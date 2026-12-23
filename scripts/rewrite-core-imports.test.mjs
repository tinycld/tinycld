import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
    applyChanges,
    coreTexts,
    missingTexts,
    rewriteCoreImports,
} from './rewrite-core-imports.mjs'

const texts = new Map([
    ['@tinycld/core/lib/dates', '@tinycld/core/shared/lib/dates'],
    ['@tinycld/core/lib/auth', '@tinycld/core/client/lib/auth'],
    // It has a `.web` and a `.native` file, and the text names neither
    ['@tinycld/core/components/Image', '@tinycld/core/client/components/Image'],
])
const rewritten = (source, file = 'a.tsx') => rewriteCoreImports(source, file, texts)

const becomes = [
    [
        'a named import',
        "import { dayOf } from '@tinycld/core/lib/dates'",
        "import { dayOf } from '@tinycld/core/shared/lib/dates'",
    ],
    [
        'a type import',
        "import type { Day } from '@tinycld/core/lib/dates'",
        "import type { Day } from '@tinycld/core/shared/lib/dates'",
    ],
    [
        'an import with double quotes',
        'import "@tinycld/core/lib/auth"',
        'import "@tinycld/core/client/lib/auth"',
    ],
    [
        'an export from',
        "export * from '@tinycld/core/lib/dates'",
        "export * from '@tinycld/core/shared/lib/dates'",
    ],
    [
        'a dynamic import',
        "const load = () => import('@tinycld/core/lib/auth')",
        "const load = () => import('@tinycld/core/client/lib/auth')",
    ],
    [
        'the import of a type in a type',
        "type Auth = typeof import('@tinycld/core/lib/auth')",
        "type Auth = typeof import('@tinycld/core/client/lib/auth')",
    ],
    [
        'the text of a Vitest mock',
        "vi.mock('@tinycld/core/lib/auth', () => ({}))",
        "vi.mock('@tinycld/core/client/lib/auth', () => ({}))",
    ],
    [
        'the text of a Jest mock',
        "jest.mock('@tinycld/core/lib/auth')",
        "jest.mock('@tinycld/core/client/lib/auth')",
    ],
    [
        'the declaration of a module',
        "declare module '@tinycld/core/lib/auth' {\n    interface Events { a: import('@tinycld/core/lib/dates').Day }\n}",
        "declare module '@tinycld/core/client/lib/auth' {\n    interface Events { a: import('@tinycld/core/shared/lib/dates').Day }\n}",
    ],
    [
        'a mock with the import of its type, which is after the callee and before the argument',
        "vi.importActual<typeof import('@tinycld/core/lib/auth')>('@tinycld/core/lib/auth')",
        "vi.importActual<typeof import('@tinycld/core/client/lib/auth')>('@tinycld/core/client/lib/auth')",
    ],
    [
        'a mock with a factory that imports',
        "vi.mock('@tinycld/core/lib/auth', () => import('@tinycld/core/lib/dates'))",
        "vi.mock('@tinycld/core/client/lib/auth', () => import('@tinycld/core/shared/lib/dates'))",
    ],
    [
        'a file with a `.web` version',
        "import { Image } from '@tinycld/core/components/Image'",
        "import { Image } from '@tinycld/core/client/components/Image'",
    ],
]
for (const [name, before, after] of becomes) {
    test(`rewrites ${name}`, () => {
        assert.deepEqual(rewritten(before), { source: after, unknown: [] })
    })
}

test('changes in any order give the same result, and two that overlap are an error', () => {
    const changes = [
        { start: 4, end: 5, text: 'long' },
        { start: 0, end: 1, text: 'x' },
    ]
    assert.equal(applyChanges('a b c', changes), 'x b long')
    assert.equal(applyChanges('a b c', changes.toReversed()), 'x b long')
    const overlapping = [...changes, { start: 3, end: 5, text: 'y' }]
    assert.throws(() => applyChanges('a b c', overlapping), /Two changes overlap at 4/)
})

test('leaves a new text, the text of another package, a comment and other strings', () => {
    const source = [
        "import { dayOf } from '@tinycld/core/shared/lib/dates'",
        "import config from '@tinycld/core/vitest-config'",
        "import { a } from '@tinycld/other/lib/auth'",
        "import { b } from '../lib/auth'",
        '// see @tinycld/core/lib/auth',
        "const text = '@tinycld/core/lib/auth'",
    ].join('\n')
    const known = new Map([
        ...texts,
        ['@tinycld/core/vitest-config', '@tinycld/core/vitest-config'],
    ])
    assert.deepEqual(rewriteCoreImports(source, 'a.ts', known), { source, unknown: [] })
})

test('names a text that it does not know, with its line, and rewrites the others', () => {
    const source =
        "import { a } from '@tinycld/core/lib/auth'\nimport { b } from '@tinycld/core/lib/gone'\n"
    assert.deepEqual(rewritten(source), {
        source: source.replace('core/lib/auth', 'core/client/lib/auth'),
        unknown: [{ line: 2, text: '@tinycld/core/lib/gone' }],
    })
})

test('names a core text that is not one whole string of an import', () => {
    const forms = [
        `\`@tinycld/core/lib/\${name}\``,
        "'@tinycld/core/lib/' + name",
        "'@tinycld/core/' + 'lib/' + name",
        "'@tinycld/core' + '/lib/auth'",
        "require.resolve('@tinycld/core/lib/auth')",
        "import.meta.resolve('@tinycld/core/lib/auth')",
    ]
    for (const form of forms) {
        const source = `import '@tinycld/core/lib/auth'\nconst a = ${form}\n`
        assert.deepEqual(rewritten(source), {
            source: source.replace('core/lib/auth', 'core/client/lib/auth'),
            unknown: [{ line: 2, text: form, reason: 'change it by hand' }],
        })
    }
    const others = [
        `\`@tinycld/core/shared/lib/\${name}\``,
        "require.resolve('@tinycld/core/client/lib/auth')",
        "'@tinycld/other/' + name",
        "name + '@tinycld/core/'",
        "path.resolve('lib')",
    ]
    for (const form of others) assert.deepEqual(rewritten(`const a = ${form}`).unknown, [], form)
})

test('leaves a file with a syntax error as it is, and names the line', () => {
    const source = "import { a } from '@tinycld/core/lib/auth'\n\nconst b = {\n"
    assert.deepEqual(rewritten(source), {
        source,
        unknown: [{ line: 4, text: 'a syntax error', reason: "'}' expected." }],
    })
    const typed = "import '@tinycld/core/lib/auth'\nexport const a = <T,>(b: T) => <p>{b}</p>\n"
    assert.deepEqual(rewritten(typed).unknown, [])
})

test('a line of the list has the new text, and the old one when more than the side is new', () => {
    const list = [
        '# x',
        '@tinycld/core/client/lib/a',
        '@tinycld/core/client/lib/notify  @tinycld/core/lib/notifications',
        '@tinycld/core/e2e-helpers',
    ].join('\n')
    assert.deepEqual(
        [...coreTexts(list)],
        [
            ['@tinycld/core/lib/a', '@tinycld/core/client/lib/a'],
            ['@tinycld/core/lib/notifications', '@tinycld/core/client/lib/notify'],
            ['@tinycld/core/e2e-helpers', '@tinycld/core/e2e-helpers'],
        ]
    )
    assert.throws(
        () => coreTexts('@x/a @x/b @x/c'),
        /Not one or two import texts: @x\/a @x\/b @x\/c/
    )
})

test('a missing text has the lane of its file, and the note of its line', () => {
    const list = '# Lane 1b\n# more\n@x/lib/forms\n@x/lib/hosts  as `lib/forms/hosts`\n'
    assert.deepEqual(
        [...missingTexts(list)],
        [
            ['@x/lib/forms', 'Lane 1b'],
            ['@x/lib/hosts', 'Lane 1b: as `lib/forms/hosts`'],
        ]
    )
    for (const wrong of ['@x/lib/forms\n', '', '#\n@x/lib/forms\n']) {
        assert.throws(() => missingTexts(wrong), /The first line does not name the lane/)
    }
})

test('the command rewrites a directory, and fails when a text has no new one', t => {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-rewrite-test-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    mkdirSync(join(dir, 'lib'))
    mkdirSync(join(dir, 'node_modules'))
    const source = "import { useAuth } from '@tinycld/core/lib/auth'\n"
    const missing = "import { x } from '@tinycld/core/lib/pocketbase'\n"
    writeFileSync(join(dir, 'lib/a.ts'), source)
    writeFileSync(join(dir, 'node_modules/a.ts'), source)
    const run = () =>
        spawnSync(process.execPath, ['scripts/rewrite-core-imports.mjs', dir], { encoding: 'utf8' })

    const good = run()
    assert.equal(good.status, 0, good.stderr)
    assert.match(good.stdout, /1 file rewritten/)
    assert.match(readFileSync(join(dir, 'lib/a.ts'), 'utf8'), /'@tinycld\/core\/client\/lib\/auth'/)
    assert.equal(readFileSync(join(dir, 'node_modules/a.ts'), 'utf8'), source)

    writeFileSync(join(dir, 'lib/b.ts'), missing)
    const bad = run()
    assert.equal(bad.status, 1)
    assert.match(bad.stdout, /lib\/b\.ts:1: @tinycld\/core\/lib\/pocketbase: Package lanes: use/)

    writeFileSync(join(dir, 'lib/b.ts'), `${source}const b = {\n`)
    const broken = run()
    assert.equal(broken.status, 1)
    assert.match(broken.stdout, /lib\/b\.ts:3: a syntax error: '}' expected/)
    assert.equal(readFileSync(join(dir, 'lib/b.ts'), 'utf8'), `${source}const b = {\n`)
})
