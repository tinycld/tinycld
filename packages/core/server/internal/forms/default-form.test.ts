import { connect, newId } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

const HOST = 'core:web_form'

let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
let guest: SignedInClient

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    admin = await clients.signIn('admin')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const ensure = ({ connection }: SignedInClient, host: string) =>
    connection.call('core.ensureDefaultForm', { host }) as Promise<{ form: string }>

// First, while the server has no form
test('a connection with no session sends no call, and no form is made', async () => {
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    onTestFinished(() => connection.close())
    // The client sends no call on a connection that the server refused
    await expect(connection.call('core.ensureDefaultForm', { host: HOST })).rejects.toMatchObject({
        code: 'offline',
    })
    expect(await rows(admin, 'core/forms')).toEqual([])
})

test('ten calls at the same time make one default form', async () => {
    const made = await Promise.all(Array.from({ length: 10 }, () => ensure(guest, HOST)))
    const ids = new Set(made.map(answer => answer.form))
    expect(ids.size).toBe(1)
    expect(await rows(admin, 'core/forms')).toEqual([
        expect.objectContaining({
            id: made[0]?.form,
            host: HOST,
            name: 'Web form',
            slug: 'web_form',
            definition: {
                version: 1,
                pages: [{ key: 'main', title: 'Web form' }],
                fields: [],
                rules: [],
                defaults: {},
                submit: { required: [] },
            },
            is_default: true,
            archived: false,
            position: 0,
        }),
    ])
})

test('a later call gives the same form and writes nothing', async () => {
    const before = await rows(admin, 'core/forms')
    const { form } = await ensure(admin, HOST)
    expect(before.map(row => row.id)).toEqual([form])
    expect(await rows(admin, 'core/forms')).toEqual(before)
})

test('refuses a host that no package provides', async () => {
    await expect(ensure(guest, 'x:y')).rejects.toMatchObject({
        code: 'rejected',
        reason: 'unknown_host',
        field: 'host',
    })
    await expect(guest.connection.call('core.ensureDefaultForm', {})).rejects.toMatchObject({
        reason: 'bad_arguments',
    })
})

// A server of its own: the tests above made the default form of the other one
test('the first form of a host that is not the default gets a default form beside it', async () => {
    const own = await startCoreServer()
    const ownClients = testClients(own)
    onTestFinished(async () => {
        ownClients.close()
        await own.stop()
    })
    const owner = await ownClients.signIn('owner')
    const id = newId()
    await insert(owner, 'core/forms', {
        id,
        host: HOST,
        name: 'Web form',
        slug: 'web_form',
        definition: { version: 1, pages: [{ key: 'main', title: 'Mine' }], fields: [] },
        is_default: false,
        archived: false,
        position: 1,
    })
    const made = await rows(owner, 'core/forms')
    expect(made).toHaveLength(2)
    expect(made).toContainEqual(
        expect.objectContaining({ id, is_default: false, slug: 'web_form_2' })
    )
    expect(made).toContainEqual(
        expect.objectContaining({ is_default: true, slug: 'web_form', position: 0 })
    )
})
