import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { termsProblems } from './package-terms.mjs'

const root = mkdtempSync(join(tmpdir(), 'tinycld-package-terms-'))
after(() => rmSync(root, { recursive: true, force: true }))
let packages = 0

/** The problems of a package `widgets` with these files. */
function problemsOf(files) {
    packages += 1
    const dir = join(root, String(packages), 'widgets')
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true })
        writeFileSync(join(dir, path), text)
    }
    return termsProblems(dir)
}

const manifest = client => `import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({ name: 'widgets', client: ${client} })`
const WITH_SLOT = manifest(`{ slots: { 'core.terms': 'terms' } }`)
const WITHOUT_SLOT = manifest(`{ slots: { 'core.issueAddress': 'lib/issues' } }`)
const IMPORT = `import { provideTerms } from '@tinycld/core/server/terms/registry'`
const CALL = `${IMPORT}\nimport terms from '@tinycld/widgets/terms'\nprovideTerms('widgets', terms)`

const NO_CALL = [
    `widgets: the manifest gives terms to the slot 'core.terms', and no file of the package calls provideTerms('widgets', …). The server would refuse each acceptance`,
]
const NO_SLOT = [
    `widgets: server/index.ts calls provideTerms, and the manifest gives nothing to the slot 'core.terms'. The app would open with no question to the owner`,
]

test('both halves, or none, are correct', () => {
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, 'server/index.ts': CALL }), [])
    assert.deepEqual(problemsOf({ 'manifest.ts': WITHOUT_SLOT, 'server/index.ts': '' }), [])
    assert.deepEqual(problemsOf({ 'manifest.ts': manifest('{}') }), [])
})

test('a slot with no call is a problem', () => {
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, 'server/index.ts': IMPORT }), NO_CALL)
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT }), NO_CALL)
})

test('a call with no slot is a problem', () => {
    const files = { 'manifest.ts': WITHOUT_SLOT, 'server/index.ts': CALL }
    assert.deepEqual(problemsOf(files), NO_SLOT)
})

test('each form of the import counts', () => {
    const calls = [
        `import { provideTerms as give } from '@tinycld/core/server/terms/registry'\ngive('widgets', terms)`,
        `import * as registry from '@tinycld/core/server/terms/registry'\nregistry.provideTerms('widgets', terms)`,
        `${IMPORT}\nconst NAME = 'widgets'\nprovideTerms(NAME, terms)`,
    ]
    for (const call of calls) {
        const files = { 'manifest.ts': WITH_SLOT, 'server/internal/terms.ts': call }
        assert.deepEqual(problemsOf(files), [], call)
    }
})

test('each form of the slot counts', () => {
    const slots = [
        `{ slots: { "core.terms": { module: 'terms' } } }`,
        `{ slots: { ['core.terms']: 'terms' } }`,
    ]
    for (const slot of slots) {
        const files = { 'manifest.ts': manifest(slot), 'server/index.ts': CALL }
        assert.deepEqual(problemsOf(files), [], slot)
    }
})

test('a comment, a text, a test and another function are no call', () => {
    const others = {
        'server/index.ts': `// ${CALL.replaceAll('\n', ' ')}\nexport const text = "provideTerms('widgets', terms)"`,
        'server/own.ts': `function provideTerms() {}\nprovideTerms('widgets', {})`,
        'server/index.test.ts': CALL,
    }
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, ...others }), NO_CALL)
    assert.deepEqual(problemsOf({ 'manifest.ts': WITHOUT_SLOT, ...others }), [])
})

test('an import of the terms by a relative path is a problem', () => {
    const problem = (file, path, name) =>
        `widgets: ${file} imports the terms as '${path}'. A file that server code imports by a relative path is server code for the build, and the web build then stops with server_code_imported. Import '@tinycld/widgets/${name}'`
    const relative = path => CALL.replace('@tinycld/widgets/terms', path)
    const slots = [
        ['server/index.ts', '../terms', 'terms', 'terms'],
        ['server/index.ts', '../terms.ts', 'terms', 'terms'],
        ['server/internal/give.ts', '../../lib/terms', 'lib/terms', 'lib/terms'],
        ['register-terms.ts', './terms', './terms.ts', 'terms'],
    ]
    for (const [file, path, module, name] of slots) {
        for (const value of [`'${module}'`, `{ module: '${module}' }`]) {
            const files = {
                'manifest.ts': manifest(`{ slots: { 'core.terms': ${value} } }`),
                [file]: relative(path),
            }
            assert.deepEqual(problemsOf(files), [problem(file, path, name)], `${path} ${value}`)
        }
    }
    const other = `${CALL}\nimport { help } from './help'`
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, 'server/index.ts': other }), [])
    // The build drops it
    const typeOnly = `${CALL}\nimport type { Terms } from '../terms'`
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, 'server/index.ts': typeOnly }), [])
})

test('a slot in a comment of the manifest is no slot', () => {
    const files = {
        'manifest.ts': `// 'core.terms': 'terms'\n${WITHOUT_SLOT}`,
        'server/index.ts': CALL,
    }
    assert.deepEqual(problemsOf(files), NO_SLOT)
})

test('a call with the name of another package is a problem, with a slot and with none', () => {
    const problem = `widgets: server/index.ts calls provideTerms('gadgets', …). A package gives only its own terms`
    const call = CALL.replace(`'widgets'`, `'gadgets'`)
    for (const text of [WITH_SLOT, WITHOUT_SLOT]) {
        const problems = problemsOf({ 'manifest.ts': text, 'server/index.ts': call })
        assert.equal(problems[0], problem)
    }
    const both = `${CALL}\nprovideTerms('gadgets', terms)`
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, 'server/index.ts': both }), [problem])
})

test('a call in a file outside server/ counts, and one in node_modules does not', () => {
    const outside = { 'server/index.ts': `import '../register-terms'`, 'register-terms.ts': CALL }
    assert.deepEqual(problemsOf({ 'manifest.ts': WITH_SLOT, ...outside }), [])
    assert.deepEqual(problemsOf({ 'manifest.ts': WITHOUT_SLOT, ...outside }), [
        NO_SLOT[0].replace('server/index.ts', 'register-terms.ts'),
    ])
    const library = { 'node_modules/library/index.js': CALL }
    assert.deepEqual(problemsOf({ 'manifest.ts': WITHOUT_SLOT, ...library }), [])
})
