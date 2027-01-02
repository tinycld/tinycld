// A real server for the tests of the routes of the reports. The package `widgets` has rows that each reader sees in part: an
// open row is for each person but a guest, and a row that is not open is for its owner alone.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    type Role,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, changeCore, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog } from '@tinycld/core/server/internal/server-log'
import { startWithJobs } from '@tinycld/core/server/internal/test-server'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'

const SCHEMA = `
import { and, bool, collection, defineSchema, eq, inList, int, or, relation, text, user } from '@ferrobase/client/schema'

const own = { owner: relation('users', { onDelete: 'cascade' }), open: bool({ default: false }) }
const isSeen = row => or(eq(row.owner, user.id), and(eq(row.open, true), inList(user.role, ['owner', 'admin', 'member'])))
const seen = fields => collection({
    fields: { ...fields, ...own },
    indexes: [{ fields: ['owner'] }],
    rules: { read: isSeen, create: () => and(), update: () => and(), delete: () => and() },
})

export default defineSchema({
    companies: seen({ name: text(), currency: text() }),
    teams: seen({ name: text() }),
    notes: seen({ title: text() }),
    parts: seen({ name: text(), kind: text(), branch: text(), size: int() }),
    orders: seen({ title: text(), amount: int(), team: relation('teams', { onDelete: 'setNull' }) }),
})
`

const SERVER = `
import { log, routes } from 'ferrobase:server'
import { provideReportSource, provideShippedReport, ReaderRefused } from '@tinycld/core/server/reports/registry'

const companyOf = async ({ db }) => (await db.find('widgets/companies', { limit: 1 }))[0]
const heading = async reader => (await companyOf(reader))?.name ?? ''
const currency = async reader => (await companyOf(reader))?.currency ?? ''
const fields = [
    { key: 'title', label: 'Title', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money', aggregates: ['sum', 'max'] },
]
const links = [{ key: 'team', label: 'Team', target: 'widgets.teams', cardinality: 'toOne', field: 'team' }]
const orders = { label: 'Orders', reads: { collection: 'widgets/orders' }, fields, links, currency }
const provide = source => provideReportSource({ routes }, source)

provide({ ...orders, key: 'widgets.orders', heading, watch: ['widgets/companies'] })
provide({
    key: 'widgets.teams', label: 'Teams', reads: { collection: 'widgets/teams' },
    links: [{ key: 'orders', label: 'Orders', target: 'widgets.orders', cardinality: 'toMany', backField: 'team' }],
    fields: [{ key: 'name', label: 'Name', type: 'text' }],
})
provide({
    ...orders, key: 'widgets.staff',
    admit: async ({ user }) => {
        if (user.role === 'guest') throw new ReaderRefused(403, 'Only the staff can see this.')
        if (user.role === 'admin') throw new ReaderRefused(409, 'Choose a branch first.')
    },
})
// A collection of its own: a report on a collection of a source with \`notLive\` is not live
provide({
    key: 'widgets.quiet', label: 'Notes', reads: { collection: 'widgets/notes' }, links: [], notLive: true,
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
})
provide({ ...orders, key: 'widgets.scoped', scope: ({ title }) => title ? [{ field: 'title', equals: title }] : [] })
const parts = {
    label: 'Parts', reads: { collection: 'widgets/parts' }, links: [],
    fields: [
        ...['name', 'kind', 'branch'].map(key => ({ key, label: key, type: 'text' })),
        { key: 'size', label: 'Size', type: 'number', aggregates: ['sum'] },
    ],
}
provide({ ...parts, key: 'widgets.parts' })
// With no branch in the query, the value is undefined
provide({ ...parts, key: 'widgets.branch_parts', scope: ({ branch }) => [{ field: 'branch', equals: branch }] })
provide({ ...parts, key: 'widgets.sized_parts', scope: ({ size }) => [{ field: 'size', equals: Number(size) }] })
provide({ ...orders, key: 'widgets.slow', heading: () => new Promise(done => setTimeout(done, 4000, 'late')) })
provide({ ...orders, key: 'widgets.faulty', heading: async () => { throw new Error('secret of the package') } })
provide({
    ...orders, key: 'widgets.hungry',
    heading: async () => {
        const held = []
        for (;;) held.push(new Uint8Array(1024 * 1024).fill(1))
    },
})

const report = (key, live) => provideShippedReport({
    key: 'widgets.' + key, title: key, revision: 1, live,
    spec: { version: 4, source: 'widgets.quiet', columns: [{ id: 'title', path: [{ field: 'title' }] }] },
})
provideShippedReport({
    key: 'widgets.of_team', title: 'Orders of a team', revision: 1,
    spec: {
        version: 4, source: 'widgets.orders',
        params: [{
            id: 'team', type: 'choice', label: 'Team',
            optionsFrom: { source: 'widgets.teams', value: [{ field: 'id' }], label: [{ field: 'name' }] },
        }],
        filter: { op: 'eq', args: [{ path: [{ link: 'team' }] }, { param: 'team' }] },
        columns: [{ id: 'title', path: [{ field: 'title' }] }, { id: 'amount', path: [{ field: 'amount' }], aggregate: 'sum' }],
        sort: [{ col: 'title' }],
    },
})
provide({ ...orders, key: 'gadgets.orders' })
report('all_quiet', false)
report('all_live', true)
`

// What only server code can do: a published report of a guest
const PROBE = `
import { kv, routes } from 'ferrobase:server'

routes.post('/reports-probe', async (request, ctx) => {
    const { op, collection, id, values, where } = await request.json()
    const { db } = ctx.admin
    if (op === 'create') return Response.json(await db.create(collection, values))
    if (op === 'update') return Response.json(await db.update(collection, id, values))
    if (op === 'delete') await db.delete(collection, id)
    // The work on a new build fails for as long as the key is there
    if (op === 'stop') await kv.set('probe.stop', true)
    if (op === 'go') await kv.delete('probe.stop')
    if (op === 'find') return Response.json({ rows: await db.find(collection, { where }) })
    return Response.json({})
})
`

export const REPORTS = 'core/reports'
/** A run with this limit has only a short time, so a test of the time limit does not wait for it. */
export const SHORT_RUN = 999
/** The square of it is too large for SQLite, so a formula with the square fails on the part of the guest only. */
const HUGE_SIZE = 4_000_000_000

const columns = [
    { id: 'title', path: [{ field: 'title' }] },
    { id: 'team', path: [{ link: 'team' }] },
    { id: 'amount', path: [{ field: 'amount' }], aggregate: 'sum' },
]

/** Each order with its team and amount, for the teams that the reader picks. */
export const ORDERS = {
    version: 4,
    source: 'widgets.orders',
    params: [
        {
            id: 'teams',
            type: 'choice',
            label: 'Teams',
            multiple: true,
            header: 'Teams: {label}',
            optionsFrom: {
                source: 'widgets.teams',
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
            },
        },
    ],
    columns,
    filter: { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
    sort: [{ col: 'title' }],
}

/** The orders with no param. */
export const plainOrders = (source = 'widgets.orders', rest: object = {}) => ({
    version: 4,
    source,
    columns,
    sort: [{ col: 'title' }],
    ...rest,
})

/** A report with the param \`parts\`: its options are the parts of a source, by their kind. */
export const partsParam = (source: string, from: object = {}) => ({
    version: 4,
    source: 'widgets.parts',
    columns: [{ id: 'name', path: [{ field: 'name' }] }],
    params: [
        {
            id: 'parts',
            type: 'choice',
            label: 'Parts',
            multiple: true,
            optionsFrom: {
                source,
                value: [{ field: 'name' }],
                label: [{ field: 'name' }],
                group: [{ field: 'kind' }],
                ...from,
            },
        },
    ],
})

export type Answer = Partial<RunResult> & {
    error?: { code: string; message: string }
    problems?: Record<string, { code: string; message: string }>
}

export const post = async (
    { fetch }: Pick<SignedInClient, 'fetch'>,
    path: string,
    body: unknown
) => {
    const answer = await fetch(`/api/${path}`, {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
    })
    const text = await answer.text()
    let parsed: Answer & Record<string, unknown> = {}
    try {
        parsed = JSON.parse(text)
    } catch {
        // An answer of the server itself can be no JSON: the text says what it is
    }
    return { status: answer.status, body: parsed, text }
}

export const run = (who: Pick<SignedInClient, 'fetch'>, body: unknown) =>
    post(who, 'widgets/reports/run', body)

/** The title, the shown team and the amount of each row, and then the total. */
export const rowsOf = ({ rows = [] }: Answer) =>
    rows.map(({ kind, cells }) =>
        kind === 'detail' ? [cells.title, cells['team@label'], cells.amount] : [kind, cells.amount]
    )

/**
 * Gives a client with an impersonation session of the owner. `auth.fetch` keeps the own token of the administrator, so
 * the call that starts the session gives the token here.
 */
export async function asImpersonator(server: Awaited<ReturnType<typeof startServer>>) {
    const authOf = () =>
        createAuth({ url: server.url, storage: memoryStorage(), plainStorage: memoryStorage() })
    const own = authOf()
    await own.signIn('user@tinycld.org', 'TestUser1234!')
    const manager = authOf()
    await manager.signIn('admin@tinycld.org', 'AdminPass1234!')
    await manager.reauth({ password: 'AdminPass1234!' })
    const answer = await manager.fetch(`${server.url}/api/auth/impersonate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user: own.user?.id }),
    })
    const { accessToken } = (await answer.json()) as { accessToken?: string }
    if (accessToken === undefined) throw new Error(`no impersonation: ${answer.status}`)
    return bearerOf(server, accessToken)
}

function bearerOf(server: Awaited<ReturnType<typeof startServer>>, token: string) {
    const authorization = `Bearer ${token}`
    const fetchAs: typeof server.fetch = (path, init) =>
        server.fetch(path, { ...init, headers: { ...init?.headers, authorization } })
    return { fetch: fetchAs }
}

/** Gives a client with an API token of the owner, for the scopes. */
export async function apiTokens(server: Awaited<ReturnType<typeof startServer>>) {
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await auth.signIn('user@tinycld.org', 'TestUser1234!')
    await auth.reauth({ password: 'TestUser1234!' })
    return async (scopes: ('read' | 'write')[]) => {
        const { token } = await auth.createApiToken({ name: 'Script', scopes, expiresInDays: 1 })
        return bearerOf(server, token)
    }
}

type CoreChange = Parameters<typeof changeCore>

/**
 * `changes`: more changes of the files of core in the copy, by the path of the file. `packageCode` is more server code
 * of the package.
 */
export async function startRouteWorld(
    changes: Record<string, CoreChange[2]> = {},
    packageCode = ''
) {
    const entryCode = `${SERVER}${packageCode}`
    const app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': entryCode })
    addPage(app)
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'reports-probe.ts'), PROBE)
    const entry = join(core, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './reports-probe'\n`)
    changeCore(app, 'reports/run-route.ts', [
        ['timeMs = RUN_MS', `timeMs = body.options?.limit === ${SHORT_RUN} ? 300 : RUN_MS`],
    ])
    changeCore(app, 'reports/current.ts', [
        [
            'const hash = await buildHash()\n    if',
            "if (await kv.get('probe.stop')) throw new Error('stopped')\n    const hash = await buildHash()\n    if",
        ],
    ])
    for (const [path, change] of Object.entries(changes)) changeCore(app, path, change)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    const logs = join(app.dir, '../logs')
    mkdirSync(logs)
    const server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    const clients = testClients(server)
    const [owner, admin, member, guest] = await Promise.all(
        (['owner', 'admin', 'member', 'guest'] as const satisfies Role[]).map(clients.signIn)
    )
    if (!owner || !admin || !member || !guest) throw new Error('nobody is signed in')

    const probe = async (values: object) => {
        const { status, body, text } = await post(owner, 'core/reports-probe', values)
        if (status !== 200) throw new Error(text)
        return body as Record<string, unknown>
    }
    const add = (who: SignedInClient, collection: string, values: Row) =>
        insert(who, `widgets/${collection}`, { id: newId(), owner: who.id, open: false, ...values })
    /** A report that server code made: only it can publish the report of a guest. */
    const addReport = async (who: Pick<SignedInClient, 'id'>, spec: unknown, values: Row = {}) => {
        const { id } = await probe({
            op: 'create',
            collection: REPORTS,
            values: { title: 'Orders', owner: who.id, spec, ...values },
        })
        return String(id)
    }
    const shipped = async (key: string) => {
        const found = await probe({
            op: 'find',
            collection: REPORTS,
            where: { shipped_key: { _eq: key } },
        })
        const [report] = found.rows as { id: string; owner: string; spec: unknown }[]
        if (!report) throw new Error(`no report ${key}`)
        return report
    }

    await add(admin, 'companies', { name: 'Acme', currency: 'EUR', open: true })
    await add(guest, 'companies', { name: 'Guest Ltd', currency: 'USD' })
    const red = await add(admin, 'teams', { name: 'Red', open: true })
    const blue = await add(admin, 'teams', { name: 'Blue', open: true })
    const own = await add(guest, 'teams', { name: 'Guests' })
    const order = (who: SignedInClient, title: string, amount: number, rest: Row) =>
        add(who, 'orders', { title, amount, ...rest })
    await order(admin, 'Alpha', 100, { team: red.id, open: true })
    await order(admin, 'Beta', 200, { team: blue.id, open: true })
    await order(admin, 'Epsilon', 1000, { team: red.id })
    await order(member, 'Delta', 40, { team: blue.id })
    await order(guest, 'Gamma', 5, { team: own.id })
    await order(guest, 'Zeta', 2, { team: blue.id })
    const part = (who: SignedInClient, name: string, kind: string, branch: string, size: number) =>
        add(who, 'parts', { name, kind, branch, size, open: who === admin })
    await part(admin, 'Axle', 'steel', 'north', 1)
    await part(admin, 'Bolt', 'steel', 'south', 2)
    await part(admin, 'Cog', 'brass', 'north', 3)
    await part(guest, 'Secret', 'secret', 'north', HUGE_SIZE)

    return {
        server,
        clients,
        logs,
        owner,
        admin,
        member,
        guest,
        teams: { red: red.id, blue: blue.id, own: own.id },
        probe,
        addReport,
        shipped,
        async stop() {
            clients.close()
            await server.stop()
            app.remove()
        },
    }
}

export type RouteWorld = Awaited<ReturnType<typeof startRouteWorld>>
