// The read rules in the statements of a report. The server puts them there, so these tests hold what the engine needs from
// it: a report has the rows of the sync, one snapshot, and the indexes of its own conditions.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, eq, exists, int, or, relation, text, user } from '@ferrobase/client/schema'

const grants = collection({
    fields: { user: relation('users', { required: true, onDelete: 'cascade' }), company: text() },
    indexes: [{ fields: ['user', 'company'] }],
})
const lines = read => collection({
    fields: { company: text(), account: text(), day: text(), amount: int(), owner: relation('users') },
    indexes: [{ fields: ['account', 'day'] }, { fields: ['owner'] }],
    rules: read && { read },
})

const ofCompany = row => exists(grants, grant => and(eq(grant.user, user.id), eq(grant.company, row.company)))

export default defineSchema({
    grants,
    heads: collection({ fields: { company: text(), name: text() }, rules: { read: ofCompany } }),
    items: collection({
        fields: { company: text(), account: text(), secret: text(), head: relation('heads') },
        indexes: [{ fields: ['account'] }, { fields: ['head'] }],
        rules: { read: ofCompany },
        fieldRules: { secret: { read: () => eq(user.role, 'member') } },
    }),
    by_role: lines(() => eq(user.role, 'member')),
    by_any_grant: lines(() => exists(grants, grant => eq(grant.user, user.id))),
    by_company: lines(row => exists(grants, grant => and(eq(grant.user, user.id), eq(grant.company, row.company)))),
    by_owner: lines(row => eq(row.owner, user.id)),
    by_owner_or_role: lines(row => or(eq(row.owner, user.id), eq(user.role, 'admin'))),
    by_nobody: lines(),
})
`

const PROBE = `
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { alias, field, rowsSql, sql, statement, table } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'

const idsOf = collection => statement(
    [{ name: alias('v'), rows: rowsSql\`SELECT \${field(collection, 'id')} AS id FROM \${table(collection)}\` }],
    sql\`SELECT id FROM \${alias('v')} ORDER BY id\`
)
const options = { timeoutMs: 5000 }

/** The read of the server, which also keeps the plan of each statement. */
const watched = (read, plans) => ({
    table: (name, where) => read.table(name, where),
    field: (collection, name) => read.field(collection, name),
    alias: name => read.alias(name),
    join: (parts, separator) => read.join(parts, separator),
    sql: (strings, ...parts) => read.sql(strings, ...parts),
    collections: () => read.collections(),
    all: async (q, given) => {
        plans.push((await read.explain(q)).map(({ detail }) => detail))
        return read.all(q, given)
    },
})

export const ids = (ctx, collection) => ctx.db.read(async read => {
    const plans = []
    const found = await serverRead(watched(read, plans)).all(idsOf(collection), options)
    return { ids: found.map(({ id }) => id), plan: plans[0] }
})

/** The rows before and after \`change\`, in one read, and then in a new one. */
export async function during(ctx, collection, change) {
    const [before, after] = await ctx.db.read(async read => {
        const reading = serverRead(read)
        const first = await reading.all(idsOf(collection), options)
        await change()
        return [first.length, (await reading.all(idsOf(collection), options)).length]
    })
    return { before, after, next: (await ids(ctx, collection)).ids.length }
}

export async function report(ctx, name, rest) {
    const key = 'widgets.' + name
    const asField = (key, type) => ({ key, label: key, type })
    const sources = buildSources([{
        key, label: 'Lines', reads: { collection: 'widgets/' + name }, links: [],
        fields: [asField('account', 'text'), asField('day', 'text'), { ...asField('amount', 'number'), aggregates: ['sum'] }],
    }], null)
    const spec = { version: 4, source: key, columns: [{ id: 'amount', path: [{ field: 'amount' }], aggregate: 'sum' }], ...rest }
    return runOf(ctx, sources, spec)
}

/** A report of the items or of their heads. Each table has a read rule that hides rows. */
export function linked(ctx, spec, maskedColumns) {
    const text = key => ({ key, label: key, type: 'text' })
    const link = { key: 'head', label: 'Head', target: 'widgets.heads', cardinality: 'toOne', field: 'head' }
    const back = { key: 'items', label: 'Items', target: 'widgets.items', cardinality: 'toMany', backField: 'head' }
    const items = { key: 'widgets.items', label: 'Items', reads: { collection: 'widgets/items' }, maskedColumns }
    const heads = { key: 'widgets.heads', label: 'Heads', reads: { collection: 'widgets/heads' } }
    const sources = buildSources([
        { ...items, fields: [text('account'), text('secret')], links: [link] },
        { ...heads, fields: [text('name')], links: [back] },
    ], null)
    return runOf(ctx, sources, { version: 4, noTotal: true, ...spec })
}

async function runOf(ctx, sources, spec) {
    const loaded = loadSpec(spec, sources.sources)
    if (loaded.refusal) throw new Error(JSON.stringify(loaded.refusal))
    const plans = []
    const reader = { user: ctx.user, db: ctx.db, query: {} }
    const result = await ctx.db.read(read => runReport({
        spec: loaded.spec, params: {}, options: {}, reader, reading: serverRead(watched(read, plans)), sources,
    }))
    return { rows: result.rows.length, cells: result.rows.map(row => row.cells), plans }
}
`

const SERVER = `
import { routes } from 'ferrobase:server'
import { during, ids, linked, report } from '@tinycld/core/server/rules-probe'

routes.post('/probe', async (request, ctx) => {
    const { op, collection, values, name, rest } = await request.json()
    const { db } = ctx.admin
    if (op === 'ids') return Response.json(await ids(ctx, collection))
    if (op === 'report') return Response.json(await report(ctx, name, rest))
    if (op === 'linked') return Response.json(await linked(ctx, rest, values))
    if (op === 'create') return Response.json(await db.create(collection, values))
    const own = await db.find('widgets/grants', { where: { user: { _eq: ctx.user.id } } })
    const change = async () => { for (const { id } of own) await db.delete('widgets/grants', id) }
    return Response.json(await during(ctx, collection, change))
})
`

const KINDS = ['by_role', 'by_any_grant', 'by_company', 'by_owner', 'by_owner_or_role', 'by_nobody']

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let ann: SignedInClient
let bob: SignedInClient
let guest: SignedInClient
let admin: SignedInClient

async function probe<T>(who: Pick<SignedIn, 'fetch'>, body: object): Promise<T> {
    const answer = await who.fetch('/api/widgets/probe', {
        method: 'POST',
        body: JSON.stringify(body),
    })
    const text = await answer.text()
    expect(answer.status, text).toBe(200)
    return JSON.parse(text)
}
const read = (who: SignedInClient, kind: string) =>
    probe<{ ids: string[]; plan: string[] }>(who, { op: 'ids', collection: `widgets/${kind}` })
const grant = (who: SignedInClient, company: string) =>
    probe(admin, { op: 'create', collection: 'widgets/grants', values: { user: who.id, company } })

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    writeFileSync(join(app.dir, 'packages/core/server/rules-probe.ts'), PROBE)
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    ann = await clients.signIn('member')
    bob = await clients.signIn('member')
    guest = await clients.signIn('guest')
    admin = await clients.signIn('admin')
    for (const kind of KINDS) {
        for (const [i, owner] of [ann, bob, guest].entries()) {
            const values = {
                company: `c${i}`,
                account: `a${i}`,
                day: '2026-03-01',
                amount: i + 1,
                owner: owner.id,
            }
            await probe(admin, { op: 'create', collection: `widgets/${kind}`, values })
        }
    }
    await grant(ann, 'c0')
    await grant(guest, 'c1')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

test('each kind of rule gives a report the rows of the sync', async () => {
    const counts: Record<string, number[]> = {}
    for (const kind of KINDS) {
        counts[kind] = []
        for (const who of [ann, bob, guest, admin]) {
            const { ids } = await read(who, kind)
            const synced = await rows(who, `widgets/${kind}`)
            expect(ids, kind).toEqual(synced.map(({ id }) => String(id)).sort())
            counts[kind]?.push(ids.length)
        }
    }
    expect(counts).toEqual({
        by_role: [3, 3, 0, 0],
        by_any_grant: [3, 0, 3, 0],
        by_company: [1, 0, 1, 0],
        by_owner: [1, 1, 1, 0],
        by_owner_or_role: [1, 1, 1, 3],
        by_nobody: [0, 0, 0, 0],
    })
})

describe('the statements of a report', () => {
    const onAccount = {
        filter: { op: 'eq', args: [{ path: [{ field: 'account' }] }, { value: 'a0' }] },
    }
    /** How each statement reads the table: `r` is its name in the fragment of the server. */
    const readsOf = async (kind: string) => {
        const body = { op: 'report', name: kind, rest: onAccount }
        const { plans } = await probe<{ plans: string[][] }>(ann, body)
        expect(plans).toHaveLength(2)
        expect(
            plans.flat().filter(step => /CORRELATED|grants/.test(step)),
            kind
        ).toEqual([])
        return plans.map(plan => plan.filter(step => / r( |$)/.test(step)))
    }

    // The server finds the grants before the statement, so the index of the filter of the report stays in use
    test.each([
        'by_role',
        'by_any_grant',
        'by_company',
    ])('%s: the rule reads no table', async kind => {
        const read = [`SEARCH r USING INDEX ix_widgets_${kind}:account,day (account=?)`]
        expect(await readsOf(kind)).toEqual([read, read])
    })

    test.each(['by_owner', 'by_owner_or_role'])('%s: the rule reads its row', async kind => {
        const read = [`SEARCH r USING INDEX ix_widgets_${kind}:owner (owner=?)`]
        expect(await readsOf(kind)).toEqual([read, read])
    })
})

describe('tables whose rules hide rows', () => {
    type Linked = { cells: object[]; plans: string[][] }
    const linked = (rest: object, values: string[] = ['secret']) =>
        probe<Linked>(ann, { op: 'linked', rest, values })
    const equals = (name: string, value: string) => ({
        op: 'eq',
        args: [{ path: [{ field: name }] }, { value }],
    })
    const secret = { id: 'secret', path: [{ field: 'secret' }] }
    const headName = { id: 'head', path: [{ link: 'head' }, { field: 'name' }] }
    /** The steps that read a table and not the rows of the statement itself. */
    const readsOf = ({ plans }: Linked) => plans.flat().filter(step => / r( |$)/.test(step))

    beforeAll(async () => {
        const create = (collection: string, values: object) =>
            probe<{ id: string }>(admin, { op: 'create', collection, values })
        for (const [name, company] of [
            ['Seen', 'c0'],
            ['Hidden', 'c9'],
        ]) {
            const head = await create('widgets/heads', { name, company })
            const item = { account: 'a0', head: head.id, company: 'c0' }
            await create('widgets/items', { ...item, secret: `of ${name}` })
            await create('widgets/items', { ...item, company: 'c9', secret: 'of nobody' })
        }
    })

    test('a joined table is read by its key, and a hidden record is no record', async () => {
        const answer = await linked({
            source: 'widgets.items',
            columns: [secret, headName],
            filter: equals('account', 'a0'),
            sort: [{ col: 'secret' }],
        })
        expect(answer.cells).toEqual([
            { secret: 'of Hidden', head: null },
            { secret: 'of Seen', head: 'Seen' },
        ])
        expect(readsOf(answer).filter(step => step.startsWith('SCAN'))).toEqual([])
        expect(readsOf(answer).join('\n')).toMatch(/SEARCH r USING .*widgets_heads.* \(id=\?\)/)
    })

    test('the rows of a parent are read by the index of their link', async () => {
        const answer = await linked({
            source: 'widgets.heads',
            columns: [
                { id: 'name', path: [{ field: 'name' }] },
                { id: 'secret', path: [{ link: 'items', mode: 'nest' }, { field: 'secret' }] },
            ],
            filter: equals('name', 'Seen'),
        })
        expect(JSON.stringify(answer.cells)).toContain('of Seen')
        expect(JSON.stringify(answer.cells)).not.toMatch(/of (Hidden|nobody)/)
        expect(readsOf(answer).join('\n')).toContain(
            'SEARCH r USING INDEX ix_widgets_items:head (head=?)'
        )
    })

    test('more records than one filter of the server takes are read by their keys too', async () => {
        const create = (collection: string, values: object) =>
            probe<{ id: string }>(admin, { op: 'create', collection, values })
        // Less than one page of a run
        const names = Array.from({ length: 150 }, (_, i) => `n${String(i).padStart(3, '0')}`)
        for (const name of names) {
            const head = await create('widgets/heads', { name, company: 'c0' })
            const item = { account: 'many', head: head.id, company: 'c0', secret: name }
            await create('widgets/items', item)
        }
        const answer = await linked({
            source: 'widgets.items',
            columns: [secret, headName],
            filter: equals('account', 'many'),
            sort: [{ col: 'secret' }],
        })
        expect(answer.cells).toEqual(names.map(name => ({ secret: name, head: name })))
        expect(readsOf(answer).filter(step => step.startsWith('SCAN'))).toEqual([])

        // The ids of the parents are a long list too. SQLite must not repeat the join for each part of it
        const toHead = [{ link: 'items', mode: 'nest' }, { link: 'head' }, { field: 'name' }]
        const parents = await linked({
            source: 'widgets.heads',
            columns: [
                { id: 'name', path: [{ field: 'name' }] },
                { id: 'head', path: toHead },
            ],
            filter: { op: 'in', args: [{ path: [{ field: 'name' }] }, { value: names }] },
        })
        expect(parents.cells).toHaveLength(2 * names.length)
        const joinsOf = (plan: string[]) => plan.filter(step => step.endsWith('LEFT-JOIN')).length
        expect(Math.max(...parents.plans.map(joinsOf))).toBe(1)
    })

    test('a condition on a field with a read rule works, and its source names the field', async () => {
        const rest = {
            source: 'widgets.items',
            columns: [secret],
            filter: equals('secret', 'of Seen'),
        }
        expect((await linked(rest)).cells).toEqual([{ secret: 'of Seen' }])
        // `pnpm run check` finds such a source
        const answer = await ann.fetch('/api/widgets/probe', {
            method: 'POST',
            body: JSON.stringify({ op: 'linked', rest, values: [] }),
        })
        expect(answer.status).toBe(500)
    })
})

describe('the answer of a rule', () => {
    test('is that of one snapshot, and the next run has the new one', async () => {
        for (const kind of ['by_any_grant', 'by_company']) {
            const who = await clients.signIn('member')
            await grant(who, 'c2')
            const seen = kind === 'by_company' ? 1 : 3
            const answer = await probe(who, { op: 'during', collection: `widgets/${kind}` })
            expect(answer, kind).toEqual({ before: seen, after: seen, next: 0 })
        }
    })
})
