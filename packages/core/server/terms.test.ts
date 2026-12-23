import { connect, newId, type Row } from '@ferrobase/client'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

const address = 'core/terms_decisions'

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient

const decisionOf = (user: Client, values: Row = {}) => ({
    id: newId(),
    package: 'shop',
    terms_version: '1',
    decision: 'accepted',
    user: user.id,
    decided_at: Date.now(),
    ...values,
})

let accepted: ReturnType<typeof decisionOf>
let declined: ReturnType<typeof decisionOf>

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
    accepted = await insert(owner, address, decisionOf(owner))
    declined = await insert(owner, address, decisionOf(owner, { decision: 'declined' }))
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const byId = async (client: Client) =>
    (await rows(client, address)).sort((a, b) => String(a.id).localeCompare(String(b.id)))

test('an owner and an admin read each decision and who made it', async () => {
    for (const client of [owner, admin]) {
        expect(await byId(client)).toEqual(
            [accepted, declined].map(row => expect.objectContaining(row))
        )
    }
})

// Each client must know which package is open, and not who opened it
test('a member and a guest read only an accepted decision, without its user', async () => {
    for (const client of [member, guest]) {
        const { user, ...open } = accepted
        const found = await rows(client, address)
        expect(found).toEqual([expect.objectContaining(open)])
        expect(found[0]).not.toHaveProperty('user')
    }
})

test('only an owner creates a decision', async () => {
    for (const client of [admin, member, guest]) {
        await expect(insert(client, address, decisionOf(client))).rejects.toMatchObject(denied)
    }
})

test('an owner creates a decision in the own name only', async () => {
    for (const other of [admin, member]) {
        await expect(insert(owner, address, decisionOf(other))).rejects.toMatchObject(denied)
    }
})

test('a decision has a package, a version and a known value', async () => {
    const empty: Row[] = [{ package: '' }, { terms_version: '' }]
    for (const values of empty) {
        await expect(insert(owner, address, decisionOf(owner, values))).rejects.toMatchObject(
            denied
        )
    }
    await expect(
        insert(owner, address, decisionOf(owner, { decision: 'maybe' }))
    ).rejects.toMatchObject({ code: 'invalid_row' })
})

test('nobody updates or deletes a decision', async () => {
    for (const client of [owner, admin, member, guest]) {
        await expect(
            update(client, address, accepted.id, { decision: 'declined' })
        ).rejects.toMatchObject(denied)
        await expect(remove(client, address, accepted.id)).rejects.toMatchObject(denied)
    }
    for (const client of [member, guest]) {
        await expect(
            update(client, address, declined.id, { decision: 'accepted' })
        ).rejects.toMatchObject(unseen)
        await expect(remove(client, address, declined.id)).rejects.toMatchObject(unseen)
    }
})

test('a connection with no session reads and writes nothing', async () => {
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    onTestFinished(() => connection.close())
    const nobody = { id: owner.id, connection }
    const signedOut = { code: 'signed_out' }
    await expect(rows(nobody, address)).rejects.toMatchObject(signedOut)
    await expect(insert(nobody, address, decisionOf(owner))).rejects.toMatchObject(signedOut)
    await expect(
        update(nobody, address, accepted.id, { decision: 'declined' })
    ).rejects.toMatchObject(signedOut)
    await expect(remove(nobody, address, accepted.id)).rejects.toMatchObject(signedOut)
})

// A decision is a record of the organization, so it stays after its user
describe('a deleted user', () => {
    test('their decision stays, with the user', async () => {
        const leaver = await clients.signIn('owner')
        const decision = await insert(leaver, address, decisionOf(leaver, { package: 'stock' }))
        // The end of the session is an error of an open connection
        leaver.connection.close()
        // Only a superuser deletes an owner
        const superuser = await server.signInAs('admin@tinycld.org')
        const answer = await superuser.fetch(`/api/auth/admin/users/${leaver.id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
        })
        expect(answer.ok, await answer.text()).toBe(true)
        expect(await rows(admin, address)).toContainEqual(expect.objectContaining(decision))
    })
})
