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

export default defineSchema({
    grants,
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
    table: name => read.table(name),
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
    const loaded = loadSpec(spec, sources.sources)
    if (loaded.refusal) throw new Error(JSON.stringify(loaded.refusal))
    const plans = []
    const reader = { user: ctx.user, db: ctx.db, query: {} }
    const result = await ctx.db.read(read => runReport({
        spec: loaded.spec, params: {}, options: {}, reader, reading: serverRead(watched(read, plans)), sources,
    }))
    return { rows: result.rows.length, plans }
}
`

const SERVER = `
import { routes } from 'ferrobase:server'
import { during, ids, report } from '@tinycld/core/server/rules-probe'

routes.post('/probe', async (request, ctx) => {
    const { op, collection, values, name, rest } = await request.json()
    const { db } = ctx.admin
    if (op === 'ids') return Response.json(await ids(ctx, collection))
    if (op === 'report') return Response.json(await report(ctx, name, rest))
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
