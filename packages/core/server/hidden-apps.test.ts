import { connect, newId } from '@ferrobase/client'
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
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

const address = 'core/hidden_apps'

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient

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

const hidden = (name: string) => ({ id: newId(), package: name })

test('an owner hides an app and shows it again', async () => {
    const row = await insert(owner, address, hidden('shop'))
    expect(await rows(owner, address)).toContainEqual(expect.objectContaining(row))
    await remove(owner, address, row.id)
    expect(await rows(owner, address)).toEqual([])
})

test('each other role reads the hidden apps, and creates and deletes none', async () => {
    const row = await insert(owner, address, hidden('stock'))
    for (const client of [admin, member, guest]) {
        expect(await rows(client, address)).toContainEqual(expect.objectContaining(row))
        await expect(insert(client, address, hidden('shop'))).rejects.toMatchObject(denied)
        await expect(remove(client, address, row.id)).rejects.toMatchObject(denied)
    }
})

test('nobody updates a row', async () => {
    const row = await insert(owner, address, hidden('forge'))
    for (const client of [owner, admin, member, guest]) {
        await expect(update(client, address, row.id, { package: 'shop' })).rejects.toMatchObject(
            denied
        )
    }
})

test('an app has one row, and the row names the app', async () => {
    await insert(owner, address, hidden('depot'))
    await expect(insert(owner, address, hidden('depot'))).rejects.toMatchObject(taken)
    await expect(insert(owner, address, hidden(''))).rejects.toMatchObject(denied)
})

test('a connection with no session reads and writes nothing', async () => {
    const row = await insert(owner, address, hidden('yard'))
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    onTestFinished(() => connection.close())
    const nobody = { id: '', connection }
    const signedOut = { code: 'signed_out' }
    await expect(rows(nobody, address)).rejects.toMatchObject(signedOut)
    await expect(insert(nobody, address, hidden('shop'))).rejects.toMatchObject(signedOut)
    await expect(update(nobody, address, row.id, { package: 'x' })).rejects.toMatchObject(signedOut)
    await expect(remove(nobody, address, row.id)).rejects.toMatchObject(signedOut)
})
