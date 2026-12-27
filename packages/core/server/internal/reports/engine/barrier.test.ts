// A formula that fails must not tell a reader that a hidden row exists. The formulas run on the server here, because its
// SQLite decides where a condition runs, and its read rules decide which rows are hidden.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// Three sets of indexes, because the plan of a statement depends on them. `covering` has the amount and not the company.
const SCHEMA = `
import { and, collection, defineSchema, eq, exists, int, relation, text, user } from '@ferrobase/client/schema'

const grants = collection({
    fields: { user: relation('users', { required: true, onDelete: 'cascade' }), company: text(), branch: text() },
    indexes: [{ fields: ['user', 'company'] }],
    rules: { create: () => and() },
})
const fields = {
    company: text(), branch: text(), account: text(), date: text(), debit: int(), note: text(),
    entry: relation('entries', { onDelete: 'cascade' }),
}
const byCompany = row => exists(grants, grant => and(eq(grant.user, user.id), eq(grant.company, row.company)))
const byBoth = row => exists(grants, grant =>
    and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.branch, row.branch)))
const plain = [{ fields: ['account', 'date'] }]
const covering = [{ fields: ['account', 'date', 'debit'] }]
const all = [...plain, { fields: ['company', 'account', 'date', 'debit'] }, { fields: ['entry'] }]
const lines = (indexes, read) => collection({ fields, indexes, rules: { read, create: () => and() } })

export default defineSchema({
    grants,
    entries: collection({
        fields: { company: text(), size: int() },
        rules: { read: byCompany, create: () => and() },
    }),
    all_one: lines(all, byCompany),
    plain_one: lines(plain, byCompany),
    covering_one: lines(covering, byCompany),
    all_both: lines(all, byBoth),
    plain_both: lines(plain, byBoth),
    covering_both: lines(covering, byBoth),
    open: lines(covering, () => and()),
})
`

const LINES = ['all_one', 'plain_one', 'covering_one', 'all_both', 'plain_both', 'covering_both']

const SERVER = `
import { routes } from 'ferrobase:server'
import { outside, rawForms, reports } from '@tinycld/core/server/barrier-probe'

routes.post('/outside', async (request, ctx) => Response.json(await outside(ctx)))

routes.post('/rows', async (request, ctx) => {
    const { names, company, id, value, hasEntry } = await request.json()
    const entry = hasEntry && await ctx.db.create('widgets/entries', { company, size: value })
    const lines = []
    for (const name of names) {
        const line = await ctx.db.create('widgets/' + name, {
            company, branch: 'b1', account: 'a1', date: '2026-03-0' + id, debit: value, ...(entry && { entry: entry.id }),
        })
        lines.push([name, line.id])
    }
    return Response.json(lines)
})
routes.post('/hidden-entry', async (request, ctx) => {
    const { size, lines } = await request.json()
    const entry = await ctx.db.create('widgets/entries', { company: 'c2', size })
    // The reader cannot see the entry, so the rules do not let them choose it
    for (const [name, id] of lines) await ctx.admin.db.update('widgets/' + name, id, { entry: entry.id })
    return new Response(entry.id)
})
// The count of the lines whose entry is the note of the line, with this note in one of the lines
routes.post('/by-note', async (request, ctx) => {
    const { note, lines } = await request.json()
    const answers = {}
    for (const [name, id] of lines) {
        await ctx.admin.db.update('widgets/' + name, id, { note })
        for (const isFile of [false, true]) {
            Object.assign(answers, await reports(ctx, name, { isFile }))
        }
    }
    return Response.json(answers)
})
routes.post('/grant', async (request, ctx) => {
    await ctx.db.create('widgets/grants', { user: ctx.user.id, company: await request.text(), branch: 'b1' })
    return new Response(null, { status: 204 })
})
routes.get('/forms', async (request, ctx) => {
    const query = new URL(request.url).searchParams
    const name = query.get('lines')
    const part = query.get('part')
    if (part === 'raw') return Response.json(await rawForms(ctx, 'widgets/' + name))
    return Response.json(await reports(ctx, name, { part: Number(part), isFile: query.has('file') }))
})
`

/** The calls for the reports on one collection. A real call runs one report, and the memory of a call is not for all of them. */
const PARTS = 6

const PROBE = `
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { openReport } from '@tinycld/core/server/internal/reports/engine/run/file'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { alias, field, rowsSql, sql, statement, table } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'

const answerOf = async run => {
    try {
        return JSON.stringify(await run())
    } catch (error) {
        return 'FAILS ' + (error.code ?? JSON.stringify(error.refusal) ?? error.message)
    }
}
const all = (ctx, statement) => ctx.db.read(read => serverRead(read).all(statement, { timeoutMs: 5000 }))

/** Each place that a formula can stand in, with one that fails for the amount of the hidden row only. */
export async function rawForms(ctx, collection) {
    const [v, e, t] = ['v', 'e', 't'].map(name => alias(name))
    const f = name => rowsSql\`\${t}.\${field(collection, name)}\`
    const rows = rowsSql\`SELECT \${f('account')} AS account, \${f('date')} AS day, \${f('debit')} AS debit, \${f('entry')} AS entry
        FROM \${table(collection)} AS \${t} WHERE \${f('account')} = \${'a1'} AND \${f('date')} >= \${'2026-03-01'} AND \${f('date')} <= \${'2026-03-31'}\`
    const entries = rowsSql\`SELECT \${field('widgets/entries', 'id')} AS entry_id, \${field('widgets/entries', 'size')} AS size
        FROM \${table('widgets/entries')}\`
    const bad = column => sql\`CASE WHEN \${column} = 424242 THEN abs(\${column} - 424242 - 9223372036854775807 - 1) ELSE 1 END\`
    const debit = bad(sql\`debit\`)
    const forms = {
        select: sql\`SELECT \${debit} AS a FROM \${v}\`,
        where: sql\`SELECT count(day) AS a FROM \${v} WHERE account = \${'a1'} AND \${debit} = 1\`,
        'where, formula first': sql\`SELECT count(day) AS a FROM \${v} WHERE \${debit} = 1 AND account = \${'a1'}\`,
        'one term': sql\`SELECT count(day) AS a FROM \${v} WHERE account = CASE WHEN \${debit} = 1 THEN \${'a1'} END\`,
        sum: sql\`SELECT sum(\${debit}) AS a FROM \${v}\`,
        order: sql\`SELECT day AS a FROM \${v} ORDER BY \${debit}, day\`,
        group: sql\`SELECT count(day) AS a FROM \${v} GROUP BY \${debit}\`,
        having: sql\`SELECT account AS a FROM \${v} GROUP BY account HAVING sum(\${debit}) > 0\`,
        join: sql\`SELECT count(day) AS a FROM \${v} JOIN \${e} ON entry_id = entry WHERE \${debit} = 1\`,
        link: sql\`SELECT count(day) AS a FROM \${v} LEFT JOIN \${e} ON entry_id = entry WHERE \${bad(sql\`size\`)} = 1\`,
        lookup: sql\`SELECT (SELECT sum(\${bad(sql\`size\`)}) FROM \${e} WHERE entry_id = entry) AS a FROM \${v} ORDER BY day\`,
    }
    const answers = {}
    for (const [name, select] of Object.entries(forms)) {
        const text = statement([{ name: v, rows }, { name: e, rows: entries }], select)
        answers[collection + ': ' + name] = await answerOf(() => all(ctx, text))
    }
    // The same formula beside the read rule
    const beside = { 'server barrier': undefined, 'server barrier with a filter': { account: { _eq: 'a1' } } }
    for (const [name, where] of Object.entries(beside)) {
        answers[collection + ': ' + name] = await answerOf(() => ctx.db.read(read => {
            const at = name => read.field(collection, name)
            const amount = at('debit')
            return read.all(read.sql\`SELECT count(*) AS a FROM \${read.table(collection, where)} WHERE \${at('account')} = \${'a1'}
                AND CASE WHEN \${amount} = 424242 THEN abs(\${amount} - 424242 - 9223372036854775807 - 1) ELSE 1 END = 1\`)
        }))
    }
    return answers
}

/**
 * The lines of the branch b1, when one of the branch b2 has an amount that the formula fails for. The index has the amount and
 * not the branch, so SQLite tries the formula first when nothing keeps it out.
 */
export async function outside(ctx) {
    const line = { company: 'c1', account: 'a1', date: '2026-03-09' }
    await ctx.db.create('widgets/open', { ...line, branch: 'b1', debit: 1 })
    await ctx.db.create('widgets/open', { ...line, branch: 'b2', debit: 424242 })
    const v = alias('v')
    const name = key => field('widgets/open', key)
    const rows = rowsSql\`SELECT \${name('debit')} AS debit FROM \${table('widgets/open')}
        WHERE \${name('account')} = \${'a1'} AND \${name('branch')} = \${'b1'}\`
    const engine = statement([{ name: v, rows }], sql\`SELECT count(debit) AS a FROM \${v}
        WHERE CASE WHEN debit = 424242 THEN abs(debit - 424242 - 9223372036854775807 - 1) ELSE 1 END = 1\`)
    return {
        engine: await answerOf(() => all(ctx, engine)),
        // The same text with no \`MATERIALIZED\` and no \`LIMIT -1\`
        server: await answerOf(() => ctx.db.read(read => {
            const at = key => read.field('widgets/open', key)
            return read.all(read.sql\`WITH v AS (SELECT \${at('debit')} AS debit FROM \${read.table('widgets/open')}
                WHERE \${at('account')} = \${'a1'} AND \${at('branch')} = \${'b1'})
                SELECT count(debit) AS a FROM v
                WHERE CASE WHEN debit = 424242 THEN abs(debit - 424242 - 9223372036854775807 - 1) ELSE 1 END = 1\`)
        })),
    }
}

const asField = (key, type, column) => ({ key, label: key, type, ...(column && { column }) })
const square = path => ({ op: 'mul', args: [{ path }, { path }] })
const debit = [{ field: 'debit' }]
const size = [{ link: 'entry' }, { field: 'size' }]
const day = { id: 'day', path: [{ field: 'day' }] }
const account = { id: 'account', path: [{ field: 'account' }] }
const isPositive = node => ({ op: 'gt', args: [node, { value: 0 }] })
const onAccount = { op: 'eq', args: [{ path: [{ field: 'account' }] }, { value: 'a1' }] }

/**
 * Whole reports: one of the parts, or the one by a note. Each one is a run or a file, which has statements of its own. The
 * square of the hidden amount is too large.
 */
export async function reports(ctx, name, { part, isFile }) {
    const lines = 'widgets.' + name
    const sources = buildSources([
        {
            key: lines, label: 'Lines', reads: { collection: 'widgets/' + name },
            fields: [asField('account', 'text'), asField('day', 'text', 'date'), asField('debit', 'number'), asField('note', 'text')],
            links: [{ key: 'entry', label: 'Entry', target: 'widgets.entries', cardinality: 'toOne', field: 'entry' }],
        },
        {
            key: 'widgets.entries', label: 'Entries', reads: { collection: 'widgets/entries' },
            fields: [asField('size', 'number')],
            links: [{ key: 'lines', label: 'Lines', target: lines, cardinality: 'toMany', backField: 'entry' }],
        },
    ], null)
    const report = rest => ({ version: 4, source: lines, columns: [day], noTotal: true, ...rest })
    const specs = {
        'a column': report({ columns: [day, { id: 'square', formula: square(debit) }] }),
        'a column of a link': report({
            columns: [day, { id: 'entry', path: [{ link: 'entry' }] }, { id: 'square', formula: square(size) }],
        }),
        'a sort on a link': report({ sort: [{ formula: square(size) }] }),
        'a filter': report({ filter: isPositive(square(debit)) }),
        'a filter with an indexed field': report({ filter: { op: 'and', args: [onAccount, isPositive(square(debit))] } }),
        'a filter on a link': report({ filter: { op: 'and', args: [onAccount, isPositive(square(size))] } }),
        'a sort': report({ sort: [{ formula: square(debit) }] }),
        'linked rows': {
            version: 4, source: 'widgets.entries', columns: [{ id: 'size', path: [{ field: 'size' }] }], noTotal: true,
            sort: [{ col: 'size' }],
            filter: { op: 'exists', link: [{ link: 'lines' }], where: isPositive(square(debit)) },
        },
    }
    const byAccount = (columns, group = {}, rest = {}) =>
        report({ columns: [account, ...columns], groups: [{ id: 'g', col: 'account', ...group }], ...rest })
    const bySquare = path => report({
        columns: [{ id: 'square', formula: square(path) }], groups: [{ id: 'g', col: 'square' }],
    })
    const sum = { op: 'sum', args: [square(debit)] }
    Object.assign(specs, {
        'a group': bySquare(debit),
        'a group on a link': bySquare(size),
        'a having': byAccount([], { having: isPositive(sum) }),
        'an order by a group': byAccount([], {}, { sort: [{ formula: sum }] }),
        'an opening row': byAccount([{ id: 'debit', path: debit }], {
            open: true, opening: { label: 'Start', cells: { debit: sum } },
        }),
        'a fill on a link': report({
            columns: [{ id: 'entry', path: [{ link: 'entry' }] }],
            groups: [{ id: 'g', col: 'entry', fill: { where: isPositive(square([{ field: 'size' }])) } }],
        }),
    })
    for (const op of ['sum', 'avg', 'min', 'max', 'count', 'countDistinct']) {
        const formula = { op, args: [square(debit)], ...(op === 'avg' && { scale: 0 }) }
        specs['a total: ' + op] = byAccount([{ id: 'total', formula }], {}, { noTotal: false })
    }
    const lookUp = (value, where, rest = {}) => ({ op: 'lookup', source: lines, value, where, pick: 'sum', ...rest })
    const outer = path => ({ outer: path })
    const sameAccount = { op: 'eq', args: [{ path: [{ field: 'account' }] }, outer([{ field: 'account' }])] }
    const and = (...args) => ({ op: 'and', args })
    const withFormula = formula => report({ columns: [day, { id: 'found', formula }] })
    const debitOf = { path: debit }
    const isAbove = i => ({ op: 'gt', args: [square(debit), { value: i }] })
    const many = formulaOf => Array.from({ length: 32 }, (_, i) => (
        { id: 'c' + i, formula: formulaOf(i, lookUp(debitOf, and(sameAccount, isAbove(i)))) }
    ))
    Object.assign(specs, {
        'the value of a lookup': withFormula(lookUp(square(debit), sameAccount)),
        'the largest value of a lookup': withFormula(lookUp(square(debit), sameAccount, { pick: 'max' })),
        'the where of a lookup': withFormula(lookUp(debitOf, and(sameAccount, isPositive(square(debit))), { pick: 'count' })),
        'the where of a lookup with a known account':
            withFormula(lookUp(debitOf, and(onAccount, isPositive(square(debit))), { pick: 'count' })),
        'the key of a lookup': withFormula(lookUp(debitOf, { op: 'eq', args: [square(debit), outer(debit)] })),
        'the value of a lookup on a link': withFormula(lookUp(square(size), sameAccount)),
        'the where of a lookup on a link': withFormula(lookUp(debitOf, and(sameAccount, isPositive(square(size))))),
        'an outer': withFormula(
            lookUp(debitOf, and(sameAccount, isPositive({ op: 'mul', args: [outer(debit), outer(debit)] })))
        ),
        'an outer on a link': withFormula(
            lookUp(debitOf, and(sameAccount, isPositive({ op: 'mul', args: [outer(size), outer(size)] })))
        ),
        'a sort on a lookup': report({ sort: [{ formula: lookUp(square(debit), sameAccount) }] }),
        'a filter on a lookup': report({ filter: isPositive(lookUp(square(debit), sameAccount)) }),
        // The read rules add to the size of a statement, which has a limit
        '32 lookups': report({ columns: [day, ...many((i, value) => value)] }),
        'the longest chain of formulas': report({
            columns: [
                day,
                ...many((i, value) => (i === 0 ? value : { op: 'add', args: [{ col: 'c' + (i - 1) }, value] })).slice(0, 28),
            ],
        }),
        'a running value': withFormula({ op: 'runningSum', args: [square(debit)] }),
        'a running value on a link': withFormula({ op: 'runningSum', args: [square(size)] }),
    })
    const sizeOfRecord = { record: 'g', path: [{ field: 'size' }] }
    const byEntry = rollup => report({
        columns: [{ id: 'entry', path: [{ link: 'entry' }] }, { id: 'found', formula: rollup }],
        groups: [{ id: 'g', col: 'entry' }],
    })
    const sameEntry = { op: 'eq', args: [{ path: [{ link: 'entry' }] }, { record: 'g', path: [{ field: 'id' }] }] }
    Object.assign(specs, {
        'a record on a link': byEntry({ op: 'mul', args: [sizeOfRecord, sizeOfRecord] }),
        'a lookup for a record': byEntry(lookUp(square(debit), sameEntry)),
    })
    const byDay = { path: [{ field: 'day' }], cell: 'found' }
    const pivot = formula => ({ ...byAccount([{ id: 'found', formula, aggregate: 'sum' }]), pivot: byDay })
    const total = { id: 'count', formula: { op: 'count', args: [debitOf] } }
    const a1 = { section: 'a1', title: 'A1', key: 'a1' }
    const keyOf = node => ({ op: 'if', args: [isPositive(node), { value: 'a1' }, { value: 'b1' }] })
    const sections = (path, ...lines) => report({
        columns: [{ id: 'key', formula: keyOf(square(path)) }, total],
        groups: [{ id: 'g', col: 'key' }],
        layout: [a1, ...lines],
    })
    const line = formula => ({ row: 'line', label: 'Line', formula })
    const computed = formula => ({ ...byAccount([total]), layout: [a1, line(formula)] })
    const child = key => [{ link: 'lines', mode: 'nest' }, { field: key }]
    const key = { groupKey: 'g' }
    Object.assign(specs, {
        'a pivot': pivot(square(debit)),
        'a pivot on a link': pivot(square(size)),
        'a section': sections(debit),
        'a section on a link': sections(size),
        'a line of a layout': sections(debit, line({ subtotal: 'a1' })),
        'a lookup in a line of a layout': computed(lookUp(square(debit), onAccount)),
        'a lookup in a line of a layout on a link': computed(lookUp(square(size), onAccount)),
        'child rows': {
            version: 4, source: 'widgets.entries', noTotal: true, sort: [{ col: 'size' }],
            columns: [
                { id: 'size', path: [{ field: 'size' }] },
                { id: 'day', path: child('day') },
                { id: 'debit', path: child('debit') },
                { id: 'square', formula: square([{ field: 'size' }]) },
            ],
        },
        'a drill value': report({
            columns: [
                { id: 'debit', path: debit },
                {
                    ...total,
                    drill: { report: 'widgets.target', levels: { g: { size: keyOf({ op: 'mul', args: [key, key] }) } } },
                },
            ],
            groups: [{ id: 'g', col: 'debit' }],
        }),
    })
    const shipped = new Map([['widgets.target', [
        { id: 'size', type: 'choice', options: [{ value: 'a1', label: 'A1' }] },
    ]]])
    const drillTargets = async () => new Map([['widgets.target', { reportId: 'r1', title: 'Target' }]])
    const isOfNote = { op: 'eq', args: [{ path: [{ link: 'entry' }] }, outer([{ field: 'note' }])] }
    const byNote = {
        ...withFormula(lookUp(debitOf, isOfNote, { pick: 'count' })),
        sort: [{ col: 'day' }],
    }
    const answers = {}
    const ofPart = Object.entries(specs).filter((_, i) => i % ${PARTS} === part)
    for (const [title, spec] of part === undefined ? [['a lookup by a note', byNote]] : ofPart) {
        // The figures of a file open nothing
        if (isFile && title === 'a drill value') continue
        answers[name + (isFile ? ': a file with ' : ': ') + title] = await answerOf(async () => {
            const loaded = loadSpec(spec, sources.sources, shipped)
            if (loaded.refusal) throw new Error('refused ' + JSON.stringify(loaded.refusal))
            const reader = { user: ctx.user, db: ctx.db, query: {} }
            const input = { spec: loaded.spec, params: {}, options: {}, reader, sources }
            return ctx.db.read(async read => {
                const reading = serverRead(read)
                if (!isFile) {
                    const result = await runReport({ ...input, reading, drillTargets })
                    return result.rows.map(row => row.cells)
                }
                const file = await openReport({ ...input, reading }, 1000)
                const cells = []
                for await (const rows of file.rows()) cells.push(...rows.map(row => row.cells))
                return cells
            })
        })
    }
    return answers
}
`

let app: ScratchApp
let server: TestServer
let ann: SignedIn
let bob: SignedIn

const post = async (who: SignedIn, path: string, body: string) => {
    const answer = await who.fetch(`/api/widgets/${path}`, { method: 'POST', body })
    expect(answer.ok).toBe(true)
    return answer
}
const addRow = (
    names: readonly string[],
    id: number,
    company: string,
    value: number,
    hasEntry = true
) => post(ann, 'rows', JSON.stringify({ names, id, company, value, hasEntry }))

async function answersOf(who: SignedIn, name: string): Promise<Record<string, string>> {
    const answers = {}
    const parts = ['raw', ...Array(PARTS).keys()]
    const ofFiles = [...Array(PARTS).keys()].map(part => `${part}&file=1`)
    for (const part of [...parts, ...ofFiles]) {
        const answer = await who.fetch(`/api/widgets/forms?lines=${name}&part=${part}`)
        expect(answer.ok ? '' : `${name} ${part}: ${await answer.text()}`).toBe('')
        Object.assign(answers, await answer.json())
    }
    return answers
}

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    // A package imports only a public file of core
    writeFileSync(join(app.dir, 'packages/core/server/barrier-probe.ts'), PROBE)
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    ann = await server.signIn()
    bob = await server.signIn()
    await post(ann, 'grant', 'c1')
    await post(bob, 'grant', 'c1')
    await post(bob, 'grant', 'c2')
    for (const id of [1, 2, 3]) await addRow(LINES, id, 'c1', id)
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

// One collection has 65 calls, and each of them loads the engine
describe.each(LINES)('a formula that fails for a hidden row of %s only', name => {
    let before: Record<string, string>
    let after: Record<string, string>
    let whoSees: Record<string, string>
    /** The visible lines have a link to a hidden entry, and there is no hidden line yet. */
    let linked: Record<string, string>
    let linkedWhoSees: Record<string, string>
    /** A visible line has the id of a hidden entry as its note, or the id of no entry. */
    let hiddenNote: Record<string, string>
    let otherNote: Record<string, string>

    beforeAll(async () => {
        // The raw forms fail for the first one, and the reports for the second one
        const amounts = [424_242, 4_000_000_000]
        const alone = [
            await addRow([name], 6, 'c1', 6, false),
            await addRow([name], 7, 'c1', 7, false),
        ]
        const lines = await Promise.all(alone.map(answer => answer.json()))
        before = await answersOf(ann, name)
        const hidden: string[] = []
        for (const [i, size] of amounts.entries()) {
            const body = JSON.stringify({ size, lines: lines[i] })
            hidden.push(await (await post(ann, 'hidden-entry', body)).text())
        }
        linked = await answersOf(ann, name)
        linkedWhoSees = await answersOf(bob, name)
        const byNote = async (note?: string) => {
            const body = JSON.stringify({ note, lines: lines[0] })
            return (await post(ann, 'by-note', body)).json()
        }
        otherNote = await byNote('0'.repeat(hidden[0]?.length ?? 0))
        hiddenNote = await byNote(hidden[0])
        for (const [i, amount] of amounts.entries()) await addRow([name], 4 + i, 'c2', amount)
        after = await answersOf(ann, name)
        whoSees = await answersOf(bob, name)
    })
    /** The forms of the engine, or those with only the barrier of the server. */
    const named = (answers: Record<string, string>, isOfEngine: boolean) =>
        Object.fromEntries(
            Object.entries(answers).filter(
                ([form]) => form.includes('server barrier') !== isOfEngine
            )
        )

    test('gives the same answer as before the row was there', () => {
        const answers = named(after, true)
        expect(Object.keys(answers)).toHaveLength(57 + 45)
        expect(Object.values(answers).filter(answer => answer.startsWith('FAILS'))).toEqual([])
        expect(answers).toEqual(named(before, true))
    })

    test('a link from a visible row to a hidden record is the same as no link', () => {
        expect(linked).toEqual(before)
        // Each form that reads a link finds the record for a reader who sees it
        const readsLink = /: (link|lookup|.* (on|of) a link)$/
        const answers = Object.entries(linkedWhoSees).filter(([form]) => readsLink.test(form))
        expect(answers).toHaveLength(15 + 13)
        expect(answers.filter(([, answer]) => !answer.includes('amount_too_large'))).toEqual([])
    })

    test('the id of a hidden record in a visible row is the same as the id of no record', () => {
        // The lines 6 and 7 have the hidden entries, so for this reader they have none, as the notes of the other lines
        const counts = [1, 2, 3, 6, 7].map(id => ({
            day: `2026-03-0${id}`,
            found: id === 6 ? 0 : 2,
        }))
        expect(Object.values(otherNote)).toEqual(Array(2).fill(JSON.stringify(counts)))
        expect(hiddenNote).toEqual(otherNote)
    })

    test('fails for a reader who sees the row', () => {
        const answers = Object.entries(named(whoSees, true))
        expect(answers.filter(([, answer]) => !answer.includes('amount_too_large'))).toEqual([])
    })

    // The barrier of the engine is then the second one
    test('the server alone keeps a formula beside the read rule from the hidden row', () => {
        const answers = named(after, false)
        expect(Object.values(answers)).toEqual(Array(2).fill('[{"a":5}]'))
        expect(answers).toEqual(named(before, false))
        expect(Object.values(named(whoSees, false))).toEqual(
            Array(2).fill(expect.stringMatching(/^FAILS/))
        )
    })
})

// The rule hides no row here, so the server has no barrier. The report must not fail for a row that it does not show
test('only the barrier of the engine keeps a formula from the visible rows outside of the report', async () => {
    const answer = await post(ann, 'outside', '')
    expect(await answer.json()).toEqual({
        engine: '[{"a":1}]',
        server: expect.stringMatching(/^FAILS/),
    })
})
