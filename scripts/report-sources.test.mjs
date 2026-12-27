import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const SCRIPT = pathToFileURL(join(import.meta.dirname, 'report-sources.mjs')).href
const root = mkdtempSync(join(tmpdir(), 'tinycld-report-sources-'))
after(() => rmSync(root, { recursive: true, force: true }))
// For the schemas of the packages
symlinkSync(join(import.meta.dirname, '../node_modules'), join(root, 'node_modules'))

const SCHEMA = `
import { and, collection, defineSchema, eq, exists, real, relation, text, user } from '@ferrobase/client/schema'
const grants = collection({ fields: { user: relation('users'), scope: text(), rate: real() } })
const fields = { name: text(), scope: text(), rate: real(), grant: relation('grants') }
export default defineSchema({
    grants,
    orders: collection({
        fields,
        rules: { read: row => exists(grants, grant => and(eq(grant.user, user.id), eq(grant.scope, row.scope))) },
    }),
    slow_orders: collection({
        fields,
        rules: {
            read: row => exists(grants, grant =>
                and(eq(grant.user, user.id), eq(grant.scope, row.scope), eq(grant.rate, row.rate))),
        },
    }),
})
`
const ENTRY = `
import { db, hooks, log, routes } from 'ferrobase:server'
import { provideReportSource } from '@tinycld/core/server/reports/registry'
import './more'
const label = 'Orders'
const source = { label, links: [], fields: [{ key: 'name', label: 'Name', type: 'text' }] }
hooks.after('widgets/orders', 'create', () => log.info('x', 'y'))
`

/** The problems of packages with these texts of the server entry after `ENTRY`. A process can read the sources one time. */
function problemsOf(calls) {
    const app = mkdtempSync(join(root, 'app-'))
    const dirs = Object.entries(calls).map(([name, text]) => {
        const files = { 'schema.ts': SCHEMA, 'server/index.ts': text, 'server/more.ts': '' }
        for (const [path, body] of Object.entries(files)) {
            mkdirSync(dirname(join(app, name, path)), { recursive: true })
            writeFileSync(join(app, name, path), body)
        }
        return join(app, name)
    })
    const code = `import { sourceProblems } from '${SCRIPT}'
console.log(JSON.stringify(await sourceProblems(${JSON.stringify(dirs)})))`
    const { status, stdout, stderr } = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', code],
        { encoding: 'utf8' }
    )
    assert.equal(status, 0, stderr)
    return JSON.parse(stdout)
}
const provide = (key, collection, more = '') =>
    `provideReportSource({ routes }, { ...source, key: '${key}', reads: { collection: '${collection}' }, ${more} })\n`

test('sound sources, also of two packages and of a built-in collection, have no problem', () => {
    const link = `links: [{ key: 'grant', label: 'Grant', target: 'widgets.grants', cardinality: 'toOne', field: 'grant' }]`
    const grants = `fields: [{ key: 'scope', label: 'Scope', type: 'text' }]`
    const color = `fields: [{ key: 'avatar_color', label: 'Color', type: 'text' }], maskedColumns: ['avatar_color']`
    const problems = problemsOf({
        widgets:
            ENTRY +
            provide('widgets.orders', 'widgets/orders', link) +
            provide('widgets.grants', 'widgets/grants', grants) +
            provide('widgets.people', 'users', color) +
            provide('widgets.slow', 'widgets/slow_orders', `slowRule: 'it has 20 rows'`),
        sprockets: ENTRY + provide('sprockets.orders', 'widgets/orders'),
        plain: 'an error for each load of this file',
    })
    assert.deepEqual(problems, [])
})

test('a source with the key of another package is a problem of the package that gives it', () => {
    const problems = problemsOf({
        widgets:
            ENTRY +
            provide('widgets.orders', 'widgets/orders') +
            provide('sprockets.parts', 'widgets/orders'),
        sprockets: ENTRY + provide('sprockets.orders', 'widgets/orders'),
    })
    assert.deepEqual(problems, [
        'widgets: it gives the source "sprockets.parts", and the key of each source of it starts with "widgets."',
    ])
})

test('a source of a wrong form is a problem, and the others are checked', () => {
    const problems = problemsOf({
        widgets: `${ENTRY}provideReportSource({ routes }, { key: 'widgets.bare', label: 'Bare' })\n`,
        sprockets: ENTRY + provide('sprockets.slow', 'widgets/slow_orders'),
    })
    assert.equal(problems.length, 4)
    assert.match(problems[0], /^widgets\.bare: `reads` is/)
    assert.match(problems[1], /^widgets\.bare: `fields` is/)
    assert.match(problems[2], /^widgets\.bare: `links` is/)
    assert.match(problems[3], /^sprockets\.slow: The read rule/)
})

const ship = (key, spec, title = 'Report') =>
    `provideShippedReport({ key: '${key}', title: '${title}', revision: 1, spec: ${JSON.stringify(spec)} })\n`

test('a shipped report that the server would not ship is a problem, also in a package with no source', () => {
    const shipping =
        "import { provideShippedReport } from '@tinycld/core/server/reports/registry'\n"
    const column = field => ({
        version: 4,
        source: 'widgets.orders',
        columns: [{ id: 'name', path: [{ field }] }],
    })
    const problems = problemsOf({
        widgets:
            ENTRY +
            provide('widgets.orders', 'widgets/orders') +
            shipping +
            ship('widgets.all', column('name')),
        sprockets:
            shipping +
            ship('sprockets.gone', column('gone')) +
            ship('sprockets.blank', column('name'), ' '),
    })
    assert.equal(problems.length, 2, problems.join('\n'))
    assert.match(problems[0], /^sprockets\.gone: columns\.0\..*gone/)
    assert.equal(problems[1], 'sprockets.blank: it needs a title')
})

test('a slow rule, a wrong column, an exception with no use and a call with no effect are problems', () => {
    const field = `fields: [{ key: 'size', label: 'Size', type: 'number' }]`
    const problems = problemsOf({
        widgets:
            ENTRY +
            provide('widgets.slow', 'widgets/slow_orders') +
            provide('widgets.sizes', 'widgets/orders', field) +
            provide('widgets.orders', 'widgets/orders', `slowRule: 'it has 20 rows'`),
        sprockets: ENTRY,
    })
    const [silent, slow, ...others] = problems
    assert.match(silent, /^sprockets: its server code names provideReportSource, and .* no source/)
    assert.match(
        slow,
        /^widgets\.slow: The read rule .* that compares rate \(real\) with rate \(real\), so/
    )
    assert.deepEqual(others, [
        'widgets.sizes: field "size": the collection "widgets/orders" has no column "size"',
        'widgets.orders: no read rule of it is slow, so remove `slowRule`',
    ])
})
