import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// No client makes a notification or a mention, so a copy of the app seeds the rows of these tests.

const NOTIFICATIONS = 'core/notifications'
const MENTIONS = 'core/comment_mentions'

const accounts = ['owner', 'admin', 'member', 'guest'].map(role => ({
    id: newId(),
    email: `${role}@example.test`,
    role,
    password: 'TestUser1234!',
}))

const notification = (user: string) => ({
    id: newId(),
    user,
    type: 'widgets_ready',
    package: 'widgets',
    title: 'A widget is ready',
    body: 'It has a new part',
    path: '/a/widgets/1',
    record_collection: 'widgets/widgets',
    record_id: 'w1',
    details: { count: 1 },
    is_read: false,
    is_dismissed: false,
    created_at: 1,
    push_state: 'sent',
})

/** As core writes it when the delivery failed at each try. */
const lost = (user: string) => ({
    ...notification(user),
    title: '',
    body: null,
    path: null,
    record_collection: null,
    record_id: null,
    details: null,
    push_state: 'not_delivered',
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

/** The rows of each account. Each test that changes one has a row of its own. */
const owned = accounts.map(({ id }) => ({
    flags: notification(id),
    lost: lost(id),
    fixed: notification(id),
    removed: notification(id),
}))
// One comment names each user. One user is also in a second comment, and in one of another collection
const mentions = [
    ...accounts.map(account => mention(account.id)),
    { ...mention(accounts[0].id), comment_id: 'c2' },
    { ...mention(accounts[0].id), comment_collection: 'widgets/notes' },
]

let app: ScratchApp
let server: TestServer
const users: Client[] = []

const writeSeed = (seeded: Record<string, Row[]>) =>
    writeFileSync(
        join(app.dir, 'packages/core/seed.ts'),
        `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    for (const account of ${JSON.stringify(accounts)}) await ctx.users.create(account)
    for (const [address, rows] of Object.entries(${JSON.stringify(seeded)})) {
        for (const row of rows) await ctx.put(address, row)
    }
})
`
    )

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const notifications = owned.flatMap(kinds => Object.values(kinds))
    writeSeed({ [NOTIFICATIONS]: notifications, [MENTIONS]: mentions })
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    for (const { email } of accounts) {
        const user = await server.signInAs(email)
        users.push({ id: user.id, connection: await connectAs(server, user) })
    }
})

afterAll(async () => {
    for (const { connection } of users) connection.close()
    await server?.stop()
    app?.remove()
})

async function stored(client: Client, id: string): Promise<Row> {
    const found = (await rows(client, NOTIFICATIONS)).find(row => row.id === id)
    if (found === undefined) throw new Error(`the user does not see the row ${id}`)
    return found
}

describe('notifications', () => {
    test('no client makes one, also not for itself', async () => {
        for (const client of users) {
            for (const { id: user } of accounts) {
                // Without the state: another rule refuses that field
                const { push_state: _state, ...row } = notification(user)
                await expect(insert(client, NOTIFICATIONS, row)).rejects.toMatchObject(denied)
            }
        }
    })

    test.each(['flags', 'lost'] as const)('a user changes the two flags: %s', async kind => {
        for (const [index, client] of users.entries()) {
            const row = owned[index][kind]
            for (const flag of ['is_read', 'is_dismissed']) {
                for (const value of [true, false, true]) {
                    await update(client, NOTIFICATIONS, row.id, { [flag]: value })
                    expect((await stored(client, row.id))[flag]).toBe(value)
                }
            }
            const changed = { ...row, is_read: true, is_dismissed: true }
            expect(await stored(client, row.id)).toMatchObject(changed)
        }
    })

    test('a user changes no other field', async () => {
        for (const [index, client] of users.entries()) {
            const { id } = owned[index].fixed
            const changes: Row = {
                user: accounts[(index + 1) % accounts.length].id,
                type: 'widgets_other',
                package: 'gadgets',
                title: 'Another title',
                body: 'x'.repeat(500_000),
                path: '/a/widgets/2',
                record_collection: 'widgets/notes',
                record_id: 'w2',
                details: { count: 2 },
                created_at: 2,
                push_state: 'waiting',
                push_devices: 'a-device',
            }
            const before = await stored(client, id)
            // A new field needs a line in `changes`
            const others = Object.keys(before).filter(
                name => !name.startsWith('_') && !['id', 'is_read', 'is_dismissed'].includes(name)
            )
            expect(Object.keys(changes).sort()).toEqual(others.sort())
            for (const [field, value] of Object.entries(changes)) {
                for (const set of [{ [field]: value }, { [field]: value, is_read: true }]) {
                    const write = update(client, NOTIFICATIONS, id, set)
                    await expect(write, field).rejects.toMatchObject(denied)
                }
            }
            expect(await stored(client, id)).toEqual(before)
        }
    })

    test('a batch with one forbidden field changes nothing', async () => {
        for (const [index, client] of users.entries()) {
            const { fixed, removed } = owned[index]
            const before = await rows(client, NOTIFICATIONS)
            const flag = { op: 'update' as const, id: removed.id, set: { is_read: true } }
            const title = { op: 'update' as const, id: fixed.id, set: { title: 'Another title' } }
            for (const batch of [
                [flag, title],
                [title, flag],
            ]) {
                const ops = batch.map(op => ({ ...op, collection: NOTIFICATIONS }))
                await expect(client.connection.write(ops)).rejects.toMatchObject(denied)
            }
            expect(await rows(client, NOTIFICATIONS)).toEqual(before)
        }
    })

    test('a user deletes its own', async () => {
        for (const [index, client] of users.entries()) {
            const { id } = owned[index].removed
            await remove(client, NOTIFICATIONS, id)
            expect((await rows(client, NOTIFICATIONS)).map(row => row.id)).not.toContain(id)
        }
    })

    test('nobody reads, changes or deletes the notification of another user', async () => {
        for (const [index, client] of users.entries()) {
            const seen = await rows(client, NOTIFICATIONS)
            expect(new Set(seen.map(({ user }) => user))).toEqual(new Set([client.id]))
            const { id } = owned[(index + 1) % owned.length].fixed
            await expect(
                update(client, NOTIFICATIONS, id, { is_read: true })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, NOTIFICATIONS, id)).rejects.toMatchObject(unseen)
        }
    })
})

describe('comment_mentions', () => {
    // A personal rule reads the mention as its owner, so the mentioned user reads the own rows
    // Also an owner, an admin and a guest: `accounts` has one of each role
    test('a client reads only the mentions of its own user, and writes none', async () => {
        for (const client of users) {
            const own = mentions.filter(({ mentioned_user }) => mentioned_user === client.id)
            expect((await rows(client, MENTIONS)).map(({ id }) => id).sort()).toEqual(
                own.map(({ id }) => id).sort()
            )
            await expect(insert(client, MENTIONS, mention(client.id))).rejects.toMatchObject(denied)
            for (const { id, mentioned_user } of mentions) {
                const refused = mentioned_user === client.id ? denied : unseen
                await expect(
                    update(client, MENTIONS, id, { target_id: 'w2' })
                ).rejects.toMatchObject(refused)
                await expect(remove(client, MENTIONS, id)).rejects.toMatchObject(refused)
            }
        }
    })

    test('one mention of a user in a comment', () => {
        const row = mention(accounts[0].id)
        writeSeed({ [MENTIONS]: [row, { ...row, id: newId() }] })
        expect(() => app.seed('twice')).toThrow(
            /unique fields comment_collection, comment_id, mentioned_user/
        )
    })
})
