import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { notificationId } from '@tinycld/core/server/internal/notify/request'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    connectAs,
    startCoreServer,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>
let users: Client[]
let other: Client

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    users = [
        await clients.signIn('owner'),
        await clients.signIn('admin'),
        await clients.signIn('member'),
        await clients.signIn('guest'),
    ]
    other = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const notification = (user: Client) => ({
    id: newId(),
    user: user.id,
    type: 'widgets.ready',
    package: 'widgets',
    title: 'A widget is ready',
    is_read: false,
    is_dismissed: false,
    created_at: 1,
})

const mention = (mentioned_user: string) => ({
    id: newId(),
    comment_collection: 'widgets/comments',
    comment_id: 'c1',
    target_collection: 'widgets/widgets',
    target_id: 'w1',
    mentioned_user,
    created_at: 1,
})

const ids = async (client: Client, name: string) => (await rows(client, name)).map(row => row.id)

describe('notifications', () => {
    test('each role creates, reads, changes and deletes its own notification', async () => {
        for (const client of users) {
            const row = await insert(client, 'core/notifications', notification(client))
            await update(client, 'core/notifications', row.id, { is_read: true })
            expect(await rows(client, 'core/notifications')).toEqual([
                expect.objectContaining({ ...row, is_read: true }),
            ])
            await remove(client, 'core/notifications', row.id)
            expect(await rows(client, 'core/notifications')).toEqual([])
        }
    })

    test('nobody creates a notification for another user, or gives one away', async () => {
        for (const client of users) {
            await expect(
                insert(client, 'core/notifications', notification(other))
            ).rejects.toMatchObject(denied)
            const row = await insert(client, 'core/notifications', notification(client))
            await expect(
                update(client, 'core/notifications', row.id, { user: other.id })
            ).rejects.toMatchObject(denied)
        }
    })

    test('nobody reads, changes or deletes the notification of another user', async () => {
        const row = await insert(other, 'core/notifications', notification(other))
        for (const client of users) {
            expect(await ids(client, 'core/notifications')).not.toContain(row.id)
            await expect(
                update(client, 'core/notifications', row.id, { is_read: true })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, 'core/notifications', row.id)).rejects.toMatchObject(unseen)
        }
        expect(await rows(other, 'core/notifications')).toContainEqual(
            expect.objectContaining({ ...row, is_read: false })
        )
    })

    // The other person would get no notification: its row is there already
    test('no client takes an id that the server can give', async () => {
        const id = await notificationId('widgets', 'note:1', 'widgets_shared', other.id)
        for (const client of users) {
            const row = notification(client)
            await expect(
                insert(client, 'core/notifications', { ...row, id })
            ).rejects.toMatchObject(denied)
            await expect(
                insert(client, 'core/notifications', { ...row, id: id.toLowerCase() })
            ).rejects.toThrow()
            // The last id that a client can take
            await insert(client, 'core/notifications', { ...row, id: `6ZZZ${row.id.slice(4)}` })
        }
    })

    test('no client says what became of the push', async () => {
        for (const client of users) {
            const row = await insert(client, 'core/notifications', notification(client))
            for (const push_state of ['sent', 'waiting', 'not_delivered']) {
                await expect(
                    update(client, 'core/notifications', row.id, { push_state })
                ).rejects.toMatchObject(denied)
                await expect(
                    insert(client, 'core/notifications', { ...notification(client), push_state })
                ).rejects.toMatchObject(denied)
            }
        }
    })

    test('no empty type, package or title', async () => {
        for (const client of users) {
            const row = await insert(client, 'core/notifications', notification(client))
            for (const empty of [{ type: '' }, { package: '' }, { title: '' }] as Row[]) {
                await expect(
                    insert(client, 'core/notifications', { ...notification(client), ...empty })
                ).rejects.toMatchObject(denied)
                await expect(
                    update(client, 'core/notifications', row.id, empty)
                ).rejects.toMatchObject(denied)
            }
        }
    })
})

// No client writes a mention, so a copy of the app seeds the rows that the tests read
describe('comment_mentions', () => {
    const accounts = ['owner', 'admin', 'member', 'guest'].map(role => ({
        id: newId(),
        email: `${role}@example.test`,
        role,
        password: 'TestUser1234!',
    }))
    // One comment names each user. One user is also in a second comment, and in one of another collection
    const stored = [
        ...accounts.map(account => mention(account.id)),
        { ...mention(accounts[0].id), comment_id: 'c2' },
        { ...mention(accounts[0].id), comment_collection: 'widgets/notes' },
    ]

    let app: ScratchApp
    let seeded: TestServer
    const readers: Client[] = []

    const writeSeed = (mentions: Row[]) =>
        writeFileSync(
            join(app.dir, 'packages/core/seed.ts'),
            `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    for (const account of ${JSON.stringify(accounts)}) await ctx.users.create(account)
    for (const row of ${JSON.stringify(mentions)}) await ctx.put('core/comment_mentions', row)
})
`
        )

    beforeAll(async () => {
        app = makeScratchApp({})
        addPage(app)
        writeSeed(stored)
        seeded = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
        for (const { email } of accounts) {
            const user = await seeded.signInAs(email)
            readers.push({ id: user.id, connection: await connectAs(seeded, user) })
        }
    })

    afterAll(async () => {
        for (const { connection } of readers) connection.close()
        await seeded?.stop()
        app?.remove()
    })

    test('no client reads or writes a mention, also not one of its own name', async () => {
        for (const client of readers) {
            expect(await rows(client, 'core/comment_mentions')).toEqual([])
            await expect(
                insert(client, 'core/comment_mentions', mention(client.id))
            ).rejects.toMatchObject(denied)
            for (const row of stored) {
                await expect(
                    update(client, 'core/comment_mentions', row.id, { target_id: 'w2' })
                ).rejects.toMatchObject(unseen)
                await expect(remove(client, 'core/comment_mentions', row.id)).rejects.toMatchObject(
                    unseen
                )
            }
        }
    })

    test('one mention of a user in a comment', () => {
        const row = mention(accounts[0].id)
        writeSeed([row, { ...row, id: newId() }])
        expect(() => app.seed('twice')).toThrow(
            /unique fields comment_collection, comment_id, mentioned_user/
        )
    })
})
