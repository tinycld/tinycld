import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
    globSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
    renameBindings,
    serverExports,
    startProjects,
    withGeneratedBindings,
    writtenAgain,
} from './type-files.mjs'

test('a new clone of a feature gets the empty file that its project extends', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const project = '{ "extends": ["../../tsconfig.json", "./tsconfig.ferrobase.json"] }'
    const files = {
        'core/manifest.ts': '',
        'fresh/tsconfig.json': project,
        'plain/tsconfig.json': '{ "extends": "../../tsconfig.json" }',
        'ready/tsconfig.json': project,
        'ready/tsconfig.ferrobase.json': '{ "files": [] }',
    }
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(app, 'packages', file, '..'), { recursive: true })
        writeFileSync(join(app, 'packages', file), text)
    }
    startProjects(app)
    const made = globSync('packages/*/tsconfig.ferrobase.json', { cwd: app }).sort()
    assert.deepEqual(
        made.map(file => [file, readFileSync(join(app, file), 'utf8')]),
        [
            ['packages/fresh/tsconfig.ferrobase.json', '{}\n'],
            ['packages/ready/tsconfig.ferrobase.json', '{ "files": [] }'],
        ]
    )
})

// The e2e run links each fixture package into packages/
test('a linked package gets the empty file too', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const real = join(app, 'tests/fixtures/packages/fruit')
    mkdirSync(real, { recursive: true })
    mkdirSync(join(app, 'packages'))
    writeFileSync(join(real, 'tsconfig.json'), '{ "extends": "./tsconfig.ferrobase.json" }')
    symlinkSync('../tests/fixtures/packages/fruit', join(app, 'packages/fruit'))
    startProjects(app)
    assert.equal(readFileSync(join(real, 'tsconfig.ferrobase.json'), 'utf8'), '{}\n')
})

// A test can import the source of a fixture while it is not linked
test('a fixture package gets the empty file in its own directory', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const fixture = join(app, 'tests/fixtures/packages/fruit')
    mkdirSync(fixture, { recursive: true })
    writeFileSync(join(fixture, 'tsconfig.json'), '{ "extends": "./tsconfig.ferrobase.json" }')
    startProjects(app)
    assert.equal(readFileSync(join(fixture, 'tsconfig.ferrobase.json'), 'utf8'), '{}\n')
})

test('a fixture package of a feature gets the empty file too', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const fixture = join(app, 'packages/fruit/tests/fixtures/packages/fruitstub')
    mkdirSync(fixture, { recursive: true })
    writeFileSync(join(fixture, 'tsconfig.json'), '{ "extends": "./tsconfig.ferrobase.json" }')
    startProjects(app)
    assert.equal(readFileSync(join(fixture, 'tsconfig.ferrobase.json'), 'utf8'), '{}\n')
})

// The fixture step of `check` reads the files of a fixture through its link
test('a file of a linked package that git keeps must be current', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    execFileSync('git', ['init', '-q', app])
    writeFileSync(join(app, '.gitignore'), 'env.d.ts\n')
    mkdirSync(join(app, 'tests/fixtures/packages/fruit'), { recursive: true })
    mkdirSync(join(app, 'packages'))
    symlinkSync('../tests/fixtures/packages/fruit', join(app, 'packages/fruit'))
    const printed = ['packages/fruit/ferrobase-rpc.ts', 'packages/fruit/env.d.ts'].join('\n')
    assert.deepEqual(writtenAgain(app, printed), ['packages/fruit/ferrobase-rpc.ts'])
})

// `ferrobase types` prints the path of each file that it wrote
test('a file that git keeps must be current, and one that git ignores must not', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const feature = join(app, 'packages/fruit')
    mkdirSync(join(app, 'packages/core/server'), { recursive: true })
    mkdirSync(feature, { recursive: true })
    for (const directory of [app, feature]) execFileSync('git', ['init', '-q', directory])
    writeFileSync(
        join(app, '.gitignore'),
        '/packages/fruit\n/slots.ts\npackages/core/server/fields.ts\n'
    )
    writeFileSync(join(feature, '.gitignore'), 'env.d.ts\n')

    const printed = [
        './slots.ts',
        './packages/core/slots.ts',
        './packages/core/server/fields.ts',
        // A feature is a git repo of its own, and its own list of ignored files counts
        './packages/fruit/slots.ts',
        './packages/fruit/env.d.ts',
        '',
    ].join('\n')
    assert.deepEqual(writtenAgain(app, printed), [
        './packages/core/slots.ts',
        './packages/fruit/slots.ts',
    ])
    assert.deepEqual(writtenAgain(app, ''), [])
})

test('a directory with no git repo is an error, not a pass', t => {
    const app = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    assert.throws(() => writtenAgain(app, './slots.ts\n'), /not a git repository/)
})

// `orchard` is a fictional export of the server module, and a package has its name
const SERVER_TYPES = `declare module 'ferrobase:server' {
    import type { Filter } from '@ferrobase/client/filter'

    export interface Schemas {}
    export const orchard: { plant(): void }
    export function reject(code: string): void
    export const db: number
}
`
const HEADER = '// Generated by ferrobase. Do not edit or format.\n'
const envText = (
    name,
    binding = name
) => `${HEADER}/// <reference types="@ferrobase/client/server" />
import type ${binding} from '../../${name}/schema'
declare module 'ferrobase:server' {
    interface Schemas {
        ${name}: typeof ${binding}
    }
}
`

/** An app with `files` below it, and the server types of Ferrobase beside it. */
function appWith(t, files, serverTypes = SERVER_TYPES) {
    const root = mkdtempSync(join(tmpdir(), 'tinycld-type-files-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const app = join(root, 'app')
    const all = { '../ferrobase/client/src/server.d.ts': serverTypes, ...files }
    for (const [file, text] of Object.entries(all)) {
        mkdirSync(dirname(join(app, file)), { recursive: true })
        writeFileSync(join(app, file), text)
    }
    return app
}

const envOf = name => `packages/${name}/server/ferrobase-env.d.ts`
const read = (app, file) => readFileSync(join(app, file), 'utf8')

test('a package with the name of an export gets another binding, and only once', t => {
    const fixture = 'tests/fixtures/packages/reject/server/ferrobase-env.d.ts'
    const ofFeature = `packages/fruit/${fixture}`
    const byHand = 'declare const orchard: 1\nimport type orchard from "x"\n'
    const app = appWith(t, {
        [envOf('orchard')]: envText('orchard'),
        [envOf('fruit')]: envText('fruit'),
        // As Ferrobase writes it for a word that it knows
        [envOf('db')]: envText('db', 'schema_db'),
        [envOf('own')]: byHand,
        [fixture]: envText('reject'),
        [ofFeature]: envText('reject'),
    })

    assert.deepEqual(renameBindings(app).sort(), [envOf('orchard'), fixture, ofFeature].sort())
    assert.equal(read(app, envOf('orchard')), envText('orchard', 'schema_orchard'))
    assert.equal(read(app, fixture), envText('reject', 'schema_reject'))
    assert.equal(read(app, ofFeature), envText('reject', 'schema_reject'))
    assert.equal(read(app, envOf('fruit')), envText('fruit'))
    assert.equal(read(app, envOf('db')), envText('db', 'schema_db'))
    assert.equal(read(app, envOf('own')), byHand)
    assert.deepEqual(renameBindings(app), [])
})

test('a list of exports that cannot be read is an error, not a pass', t => {
    const app = appWith(t, { [envOf('orchard')]: envText('orchard') }, 'export {}\n')
    assert.throws(
        () => renameBindings(app),
        /no export of 'ferrobase:server' found in .*server\.d\.ts/
    )
})

test('the server types of the pin give their exports', () => {
    const names = serverExports(fileURLToPath(new URL('..', import.meta.url)))
    for (const name of ['db', 'jobs', 'log']) assert.ok(names.includes(name), name)
    assert.ok(!names.includes('Schemas'))
})

// `ferrobase build` compares the file with its own text
test('a build reads the text that Ferrobase wrote, and then the file is renamed again', t => {
    const app = appWith(t, {
        [envOf('orchard')]: envText('orchard'),
        [envOf('db')]: envText('db', 'schema_db'),
    })
    renameBindings(app)
    const seen = withGeneratedBindings(app, () => read(app, envOf('orchard')))
    assert.equal(seen, envText('orchard'))
    assert.equal(read(app, envOf('orchard')), envText('orchard', 'schema_orchard'))

    const stop = () => {
        throw new Error('stop')
    }
    assert.throws(() => withGeneratedBindings(app, stop), /stop/)
    assert.equal(read(app, envOf('orchard')), envText('orchard', 'schema_orchard'))
})

test('`tsc` sees the schema of a package with the name of an export', t => {
    const app = appWith(t, {
        [envOf('orchard')]: envText('orchard'),
        'packages/orchard/schema.ts':
            "declare const schema: { tree: 'oak' }\nexport default schema\n",
        'server.d.ts':
            "declare module 'ferrobase:server' {\n    export interface Schemas {}\n    export const orchard: { plant(): void }\n}\n",
        'use.ts':
            "import type { Schemas } from 'ferrobase:server'\nexport const tree: Schemas['orchard']['tree'] = 'oak'\n",
        'tsconfig.json': JSON.stringify({
            compilerOptions: { strict: true, noEmit: true, types: [], skipLibCheck: false },
            files: ['server.d.ts', envOf('orchard'), 'use.ts'],
        }),
    })
    // The reference of the generated file, with nothing in it
    const client = join(app, 'node_modules/@ferrobase/client')
    mkdirSync(client, { recursive: true })
    writeFileSync(join(client, 'server.d.ts'), '')
    const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
    const check = () => spawnSync(process.execPath, [tsc, '-p', app], { encoding: 'utf8' })

    assert.match(check().stdout, /use\.ts.*TS2339/)
    renameBindings(app)
    const after = check()
    assert.equal(after.status, 0, after.stdout)
})
