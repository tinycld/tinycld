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
    // The e2e run links the fixture packages, which are outside packages/
    mkdirSync(join(app, 'fixtures/linked'), { recursive: true })
    writeFileSync(join(app, 'fixtures/linked/tsconfig.json'), project)
    symlinkSync(join(app, 'fixtures/linked'), join(app, 'packages/linked'))
    // A unit test imports the schema of a fixture from its own place, also in a clone with no e2e run before
    mkdirSync(join(app, 'tests/fixtures/packages/unlinked'), { recursive: true })
    writeFileSync(join(app, 'tests/fixtures/packages/unlinked/tsconfig.json'), project)
    startProjects(app)
    assert.equal(
        readFileSync(join(app, 'tests/fixtures/packages/unlinked/tsconfig.ferrobase.json'), 'utf8'),
        '{}\n'
    )
    assert.equal(readFileSync(join(app, 'fixtures/linked/tsconfig.ferrobase.json'), 'utf8'), '{}\n')
    const made = globSync('packages/*/tsconfig.ferrobase.json', { cwd: app }).sort()
    assert.deepEqual(
        made.map(file => [file, readFileSync(join(app, file), 'utf8')]),
        [
            ['packages/fresh/tsconfig.ferrobase.json', '{}\n'],
            ['packages/ready/tsconfig.ferrobase.json', '{ "files": [] }'],
        ]
    )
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
