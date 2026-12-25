import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Role,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    connectAs,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// `core.notifySelf`: a client asks for a notification of its own user, of a package that has its own collection and jobs.

const SCHEMA = `
import { collection, defineSchema, relation } from '@ferrobase/client/schema'
export default defineSchema({ notes: collection({ fields: { reader: relation('users') } }) })
`

const SERVER = `
import { jobs, log, newId, push, routes } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

const kind = { package: 'widgets', isMutable: true }
provideNotificationKinds('widgets', [
    { ...kind, type: 'widgets_ready', access: 'self' },
    { ...kind, type: 'widgets_failed', access: 'administrators' },
    {
        ...kind,
        type: 'widgets_shared',
        access: 'record',
        // Only a job of this package can read its collection
        canRead: async (reader, { id }, db) => (await db.get('widgets/notes', id))?.reader === reader.id,
    },
    { ...kind, type: 'widgets_breaks', access: 'record', canRead: async () => { throw new Error('no answer') } },
])
bindNotifications({ jobs, log, newId, push }, 'widgets')

routes.post('/notes', async (request, { admin: { db } }) =>
    Response.json(await db.create('widgets/notes', await request.json())), { public: true })
`

let app: ScratchApp
let server: TestServer
/** For the log of the server. */
let directory: string
let clients: ReturnType<typeof testClients>
const by = {} as Record<Role, SignedInClient>

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    directory = mkdtempSync(join(tmpdir(), 'tinycld-notify-self-'))
    server = await startWithJobs(() =>
        startWithLog(directory, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
    for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
        by[role] = await clients.signIn(role)
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

const ready = { package: 'widgets', type: 'widgets_ready', title: 'Ready' }

/** For a refusal: its error has the code. */
const notifySelf = ({ connection }: SignedInClient, notification: Row) =>
    connection.call('core.notifySelf', notification)

/** For a call that must work: its error has the log. */
const ask = (client: SignedInClient, notification: Row) =>
    withLog(server, () => notifySelf(client, notification))

const settle = (options?: Parameters<typeof settleJobs>[1]) =>
    withLog(server, () => settleJobs(server, options))

/** The code of the server code is the reason. */
const refusal = (reason: string) => ({ code: 'rejected', reason })

async function titled(client: SignedInClient, title: string) {
    return (await rows(client, 'core/notifications')).filter(row => row.title === title)
}

async function makeNote(reader: SignedInClient): Promise<{ collection: string; id: string }> {
    const body = JSON.stringify({ reader: reader.id })
    return withLog(server, async () => {
        const answer = await server.fetch('/api/widgets/notes', { method: 'POST', body })
        expect(answer.ok, await answer.clone().text()).toBe(true)
        const { id } = await answer.json()
        return { collection: 'widgets/notes', id }
    })
}

test('each role gets the row, and nobody else', async () => {
    for (const client of Object.values(by)) {
        const title = `For ${client.id}`
        const more = { body: 'Text', path: '/a/widgets/1', details: { count: 3 } }
        expect(await ask(client, { ...ready, ...more, title })).toEqual({ queued: true })
        await settle()
        expect(await titled(client, title)).toEqual([
            expect.objectContaining({
                ...more,
                user: client.id,
                type: 'widgets_ready',
                package: 'widgets',
                is_read: false,
                is_dismissed: false,
                // The user is in the app, so no push goes out
                push_state: null,
            }),
        ])
        for (const other of Object.values(by)) {
            if (other !== client) expect(await titled(other, title)).toEqual([])
        }
    }
})

test('two calls give two rows', async () => {
    const twice = { ...ready, title: 'Twice' }
    await Promise.all([ask(by.member, twice), ask(by.member, twice)])
    await settle()
    expect(await titled(by.member, 'Twice')).toHaveLength(2)
})

test('a kind of a record still asks if the user can read the record', async () => {
    const record = await makeNote(by.member)
    const shared = { package: 'widgets', type: 'widgets_shared', title: 'Shared', record }
    await ask(by.member, shared)
    await ask(by.owner, shared)
    await settle()
    expect(await titled(by.member, 'Shared')).toHaveLength(1)
    expect(await titled(by.owner, 'Shared')).toEqual([])
})

test('a kind of the administrators is not for a member', async () => {
    const failed = { package: 'widgets', type: 'widgets_failed', title: 'Failed' }
    await ask(by.member, failed)
    await ask(by.admin, failed)
    await settle()
    expect(await titled(by.member, 'Failed')).toEqual([])
    expect(await titled(by.admin, 'Failed')).toHaveLength(1)
})

test('a user cannot make the notice of a loss for the administrators', async () => {
    const record = { collection: 'widgets/notes', id: newId() }
    await ask(by.member, { package: 'widgets', type: 'widgets_breaks', title: 'Breaks', record })
    await settle({ expected: 'no answer' })
    // The delivery did end in a loss
    const own = await rows(by.member, 'core/notifications')
    expect(own.filter(({ push_state }) => push_state === 'not_delivered')).toHaveLength(1)
    for (const client of [by.owner, by.admin]) {
        const types = (await rows(client, 'core/notifications')).map(({ type }) => type)
        expect(types).not.toContain('core.notification.delivery_failed')
    }
})

test('a long title and a long body are cut', async () => {
    await ask(by.member, { ...ready, title: 'a'.repeat(300), body: 'b'.repeat(500_000) })
    await settle()
    const [row] = await titled(by.member, `${'a'.repeat(199)}…`)
    expect(row.body).toBe(`${'b'.repeat(999)}…`)
})

describe('refuses', () => {
    const record = { collection: 'widgets/notes', id: newId() }
    const longName = `widgets/${'x'.repeat(200)}`

    test.each<[string, string, Row]>([
        ['a user, also the own one', 'bad_arguments', { user: 'u1' }],
        ['a key', 'bad_arguments', { key: 'k1' }],
        ['no type', 'bad_arguments', { type: null }],
        ['a list in the details', 'bad_arguments', { details: { list: [1] } }],
        ['a package that is not there', 'unknown_notification', { package: 'gadgets' }],
        ['a type of core', 'unknown_notification', { type: 'automation' }],
        ['a type of another package', 'unknown_notification', { package: 'core' }],
        ['a record kind with no record', 'bad_notification', { type: 'widgets_shared' }],
        // The log has the record, so it must be no text of the user
        ['a text as the id', 'bad_arguments', { record: { ...record, id: 'my secret' } }],
        ['a text with an id', 'bad_arguments', { record: { ...record, id: `${record.id}\nx` } }],
        ['a text as the collection', 'bad_arguments', { record: { ...record, collection: 'A b' } }],
        ['a long collection', 'bad_notification', { record: { ...record, collection: longName } }],
        ['large details', 'bad_notification', { details: { text: 'x'.repeat(8 * 1024) } }],
        [
            'more than 100 details',
            'bad_notification',
            { details: Object.fromEntries(Array.from({ length: 101 }, (_, at) => [`d${at}`, 1])) },
        ],
        ['a long path', 'bad_notification', { path: `/a/${'x'.repeat(998)}` }],
        ['a path out of the app', 'bad_notification', { path: 'https://example.com' }],
        ['an empty title', 'bad_notification', { title: ' ' }],
    ])('%s', async (_name, code, change) => {
        const before = await rows(by.guest, 'core/notifications')
        const refused = notifySelf(by.guest, { ...ready, ...change })
        await expect(refused).rejects.toMatchObject(refusal(code))
        await settle()
        expect(await rows(by.guest, 'core/notifications')).toHaveLength(before.length)
    })

    test('an API token that can only read', async () => {
        const user = await clients.signIn('member')
        await ask(user, { ...ready, title: 'Before the token' })
        await settle()
        const [row] = await titled(user, 'Before the token')
        const token = await withLog(server, async () => {
            const answer = await user.fetch('/api/auth/tokens', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'A script', scopes: ['read'], expiresInDays: 1 }),
            })
            expect(answer.ok, await answer.clone().text()).toBe(true)
            return answer.json()
        })
        const connection = await connectAs(server, token)
        const script = { ...user, connection }
        const refused = { code: 'insufficient_scope' }
        try {
            // It is a token of this user
            expect(await titled(script, 'Before the token')).toEqual([row])
            await expect(notifySelf(script, ready)).rejects.toMatchObject(refused)
            await expect(
                update(script, 'core/notifications', String(row.id), { is_read: true })
            ).rejects.toMatchObject(refused)
        } finally {
            connection.close()
        }
        await settle()
        expect(await rows(user, 'core/notifications')).toEqual([row])
    })

    test('a call too many, and the other users go on', async () => {
        const busy = await clients.signIn('member')
        const title = `Many ${newId()}`
        // One after the other: a connection has a limit of calls at one time
        for (let call = 0; call < 60; call += 1) await ask(busy, { ...ready, title })
        for (let call = 0; call < 2; call += 1) {
            const refused = refusal('too_many_requests')
            await expect(notifySelf(busy, { ...ready, title })).rejects.toMatchObject(refused)
        }
        expect(await ask(by.member, ready)).toEqual({ queued: true })
        await settle()
        expect(await titled(busy, title)).toHaveLength(60)
    })
})
