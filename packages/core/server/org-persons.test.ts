import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { type Client, rows, testClients } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

type Persons = Rpc['core.persons']['result']

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: Client
let admin: Client
let member: Client
let guest: Client

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const personsFor = async ({ connection }: Client) =>
    (await connection.call('core.persons', null)) as Persons

const idsFor = async (caller: Client) => (await personsFor(caller)).map(({ id }) => id)

async function changeUser({ id }: Client, method: 'PATCH' | 'DELETE', set?: object) {
    const manager = await server.signIn({ role: 'owner' })
    const answer = await manager.fetch(`/api/auth/admin/users/${id}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(set),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

/** The rows of `users` as an owner reads them: with each email. */
async function accounts() {
    const all = await rows(owner, 'users')
    return new Map(all.map(row => [row.id, row]))
}

test('an owner, an admin and a member get the email of each person', async () => {
    const stored = await accounts()
    expect(stored.get(owner.id)?.email).toEqual(expect.stringContaining('@'))
    for (const caller of [owner, admin, member]) {
        const persons = await personsFor(caller)
        for (const user of [owner, admin, member, guest]) {
            expect(persons).toContainEqual({
                id: user.id,
                name: stored.get(user.id)?.name,
                email: stored.get(user.id)?.email,
                isGuest: user === guest,
            })
        }
    }
})

test('a guest gets the same persons with no email', async () => {
    const persons = await personsFor(guest)
    expect(persons.map(({ id }) => id)).toEqual(await idsFor(owner))
    expect(persons.filter(({ email }) => email !== null)).toEqual([])
})

test('a person has four fields and no other', async () => {
    for (const caller of [owner, member, guest]) {
        for (const person of await personsFor(caller)) {
            expect(Object.keys(person).sort()).toEqual(['email', 'id', 'isGuest', 'name'])
        }
    }
})

test('a user who is disabled is not in the list, and comes back', async () => {
    const user = await clients.signIn('member')
    const listed = async () => {
        const lists = await Promise.all([owner, member, guest].map(idsFor))
        return lists.map(ids => ids.includes(user.id))
    }
    expect(await listed()).toEqual([true, true, true])
    user.connection.close()
    await changeUser(user, 'PATCH', { disabled: true })
    expect(await listed()).toEqual([false, false, false])
    await changeUser(user, 'PATCH', { disabled: false })
    expect(await listed()).toEqual([true, true, true])
})

test('a user who is deleted is not in the list, and the row in users stays', async () => {
    const user = await clients.signIn('member')
    user.connection.close()
    await changeUser(user, 'DELETE')
    expect((await accounts()).get(user.id)).toMatchObject({ deleted: true })
    for (const caller of [owner, member, guest]) {
        expect(await idsFor(caller)).not.toContain(user.id)
    }
})
