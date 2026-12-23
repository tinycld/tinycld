import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    taken,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const USAGE = 'core/storage_usage'
const ABOVE_32_BITS = 5 * 2 ** 40 + 1

// No client writes a counter, so the package of the copy gets a route that does, as the hook of a package will
const WRITER = `
import { routes } from 'ferrobase:server'

routes.post(
    '/usage',
    async (request, ctx) => {
        await ctx.admin.db.create('${USAGE}', await request.json())
        return new Response(null, { status: 204 })
    },
    { public: true }
)
`

// Only a seed can take the row of a user out of `users`: the delete by an admin keeps it
const LEAVER = `
import { defineSeed } from '@ferrobase/client/seed'

export default defineSeed(async ctx => {
    if (ctx.env !== 'test-leaver') return
    const email = 'leaver@widgets.test'
    const password = 'LeaverPass1234!'
    const { id } = await ctx.users.create({ email, name: 'Leaver', role: 'member', password })
    const counter = { package: 'widgets', bytes: ${ABOVE_32_BITS} }
    await ctx.db.create('${USAGE}', { ...counter, id: ctx.id('total'), entry: 'widgets:' })
    await ctx.db.create('${USAGE}', { ...counter, id: ctx.id('leaver'), entry: 'widgets:' + id, user: id })
    await ctx.users.delete(email)
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient
/** A guest with a counter. `guest` has none. */
let visitor: SignedInClient
let total: Row
let ofMember: Row
let ofVisitor: Row

const counter = (user: string | null, bytes: number) => ({
    id: newId(),
    entry: `widgets:${user ?? ''}`,
    package: 'widgets',
    user,
    bytes,
})

async function addCounter(row: Row) {
    const headers = { 'Content-Type': 'application/json' }
    const body = JSON.stringify(row)
    return server.fetch('/api/widgets/usage', { method: 'POST', headers, body })
}

const usageRows = (client: SignedInClient) => rows(client, USAGE)

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': WRITER, 'seed.ts': LEAVER })
    addPage(app)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
    visitor = await clients.signIn('guest')
    total = counter(null, ABOVE_32_BITS)
    ofMember = counter(member.id, 10)
    ofVisitor = counter(visitor.id, 20)
    for (const row of [total, ofMember, ofVisitor]) {
        const answer = await addCounter(row)
        expect(answer.status, await answer.text()).toBe(204)
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

describe('the counters of storage', () => {
    test('an owner and an admin read each counter', async () => {
        for (const client of [owner, admin]) {
            const found = await usageRows(client)
            expect(found).toHaveLength(3)
            expect(found).toContainEqual(expect.objectContaining(total))
        }
    })

    test('a user reads only the counter of that user, not the total', async () => {
        expect(await usageRows(member)).toEqual([expect.objectContaining(ofMember)])
        expect(await usageRows(visitor)).toEqual([expect.objectContaining(ofVisitor)])
        expect(await usageRows(guest)).toEqual([])
    })

    test('no client makes, changes or deletes a counter', async () => {
        for (const client of [owner, admin, member, guest]) {
            await expect(insert(client, USAGE, counter(client.id, 0))).rejects.toMatchObject(denied)
        }
        const id = String(ofMember.id)
        for (const client of [owner, member]) {
            await expect(update(client, USAGE, id, { bytes: 0 })).rejects.toMatchObject(denied)
            await expect(remove(client, USAGE, id)).rejects.toMatchObject(denied)
        }
        expect(await usageRows(owner)).toContainEqual(expect.objectContaining(ofMember))
    })

    test('has only one total for each package, also with a null user', async () => {
        const answer = await addCounter(counter(null, 1))
        expect(await answer.json()).toMatchObject({ error: taken })
        expect(await usageRows(owner)).toHaveLength(3)
    })

    // The row in `users` stays, so no cascade runs (G78)
    test('the counter of a user that an admin deletes stays', async () => {
        const leaver = await clients.signIn('member')
        const row = counter(leaver.id, 30)
        expect((await addCounter(row)).status).toBe(204)
        leaver.connection.close()
        const url = `/api/auth/admin/users/${leaver.id}`
        const headers = { 'Content-Type': 'application/json' }
        const answer = await owner.fetch(url, { method: 'DELETE', headers })
        expect(answer.ok, await answer.text()).toBe(true)
        expect(await usageRows(owner)).toContainEqual(expect.objectContaining(row))
    })

    test('a user row that goes away takes its counter, and the total stays', () => {
        const data = mkdtempSync(join(tmpdir(), 'tinycld-usage-'))
        try {
            app.run(['seed', '--env', 'test-leaver', '--data', data])
            const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
            const found = database.prepare('SELECT entry, bytes FROM core_storage_usage').all()
            database.close()
            expect(found).toEqual([{ entry: 'widgets:', bytes: ABOVE_32_BITS }])
        } finally {
            rmSync(data, { recursive: true, force: true })
        }
    })
})
