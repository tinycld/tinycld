import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { packageLevelProblems } from './package-level.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HELPER = join(APP_DIR, 'packages/core/schema/package-level.ts')

// Inside the app, so the imports of a schema resolve
let app
before(() => {
    mkdirSync(join(APP_DIR, '.ferrobase'), { recursive: true })
    app = mkdtempSync(join(APP_DIR, '.ferrobase/package-level-'))
})
after(() => rmSync(app, { recursive: true, force: true }))

const own = 'eq(row.owner, user.id)'
const level = "mayReadPackage('widgets')"

/** A package `widgets` in an app of its own, with one collection for each rule. */
function widgets(rules, exceptions) {
    const dir = join(mkdtempSync(join(app, 'app-')), 'packages/widgets')
    mkdirSync(join(dir, 'schema'), { recursive: true })
    writeFileSync(join(dir, 'manifest.ts'), "export default { name: 'widgets' }\n")
    const collections = Object.entries(rules).map(
        ([name, rule]) =>
            `    ${name}: collection({ fields: { owner: text(), open: text() }, rules: { ${rule ? `read: row => ${rule}` : ''} } }),`
    )
    writeFileSync(
        join(dir, 'schema.ts'),
        [
            "import { and, collection, defineSchema, eq, not, or, text, user } from '@ferrobase/client/schema'",
            `import { mayReadPackage } from '${HELPER}'`,
            'export default defineSchema({',
            ...collections,
            '})',
        ].join('\n')
    )
    if (exceptions) {
        writeFileSync(join(dir, 'schema/read-exceptions.json'), JSON.stringify(exceptions))
    }
    return resolve(dir, '../..')
}

const problemsOf = (rules, exceptions) => packageLevelProblems(widgets(rules, exceptions))
const noTerm = name => `widgets: schema.ts: the read rule of "${name}" has no mayReadPackage`
const entry = (name, text) => `widgets: schema/read-exceptions.json: "${name}" ${text}`
const why = 'A public link'

test('a rule passes with the term in its and, and a collection with no rule passes', async () => {
    const problems = await problemsOf({
        alone: level,
        root: `and(${own}, ${level})`,
        nested: `and(${own}, and(eq(row.open, 'yes'), ${level}))`,
        closed: null,
    })
    assert.deepEqual(problems, [])
})

test('a rule fails with no term, with the term in an or or a not, and with another name', async () => {
    const problems = await problemsOf({
        none: own,
        branch: `or(${own}, ${level})`,
        negated: `and(${own}, not(${level}))`,
        other: `and(${own}, mayReadPackage('gadgets'))`,
    })
    assert.deepEqual(problems, ['none', 'branch', 'negated', 'other'].map(noTerm))
})

test('each kind of exception lets its rule pass', async () => {
    const problems = await problemsOf(
        { shared: `or(eq(row.open, 'yes'), and(${own}, ${level}))`, own },
        { shared: { kind: 'branch', reason: why }, own: { kind: 'none', reason: why } }
    )
    assert.deepEqual(problems, [])
})

test('"branch" still needs the term with the right name, and not under a not', async () => {
    const problems = await problemsOf(
        { none: own, negated: `not(${level})`, other: `or(${own}, mayReadPackage('gadgets'))` },
        Object.fromEntries(
            ['none', 'negated', 'other'].map(name => [name, { kind: 'branch', reason: why }])
        )
    )
    const text = 'is "branch", and the rule does not have the term with the name of the package'
    assert.deepEqual(
        problems,
        ['none', 'negated', 'other'].map(name => entry(name, text))
    )
})

test('an entry that is not needed, names nothing or has no reason fails', async () => {
    const problems = await problemsOf(
        { good: level, closed: null, own },
        {
            good: { kind: 'none', reason: why },
            closed: { kind: 'none', reason: why },
            gone: { kind: 'none', reason: why },
            own: { kind: 'none', reason: ' ' },
        }
    )
    assert.deepEqual(problems, [
        entry('good', 'is not needed: remove it'),
        entry('closed', 'is not needed: remove it'),
        entry('gone', 'names no collection of the schema'),
        entry('own', 'needs a "kind" (branch or none) and a "reason"'),
    ])
})

test('a link of a fixture in packages/ is read one time', async () => {
    const dir = widgets({ own })
    mkdirSync(join(dir, 'tests/fixtures/packages'), { recursive: true })
    symlinkSync('../../../packages/widgets', join(dir, 'tests/fixtures/packages/widgets'))
    assert.deepEqual(await packageLevelProblems(dir), [noTerm('own')])
})

test('with a name, only that package is read', async () => {
    assert.deepEqual(await packageLevelProblems(widgets({ own }), ['gadgets']), [])
})
