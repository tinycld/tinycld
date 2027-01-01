import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
import { join } from 'node:path'
import { test } from 'node:test'
import { startProjects, writtenAgain } from './type-files.mjs'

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
