import { newId } from '@ferrobase/client'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import {
    insert,
    type Role,
    remove,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const facetsAs = async ({ connection }: SignedInClient) =>
    (await connection.call('core.auditFacets', null)) as Rpc['core.auditFacets']['result']

test('a manager gets each verb and each type of the log one time, in order', async () => {
    const [owner, admin] = [await clients.signIn('owner'), await clients.signIn('admin')]
    const label = () => ({ id: newId(), name: 'Urgent', color: 'red', scope: 'shared', user: null })
    const [first] = [await insert(owner, 'core/labels', label())]
    await insert(owner, 'core/labels', label())
    await insert(owner, 'user_groups', { id: newId(), name: 'Designers', description: '' })
    await remove(owner, 'core/labels', first.id)
    const expected = {
        verbs: ['created', 'deleted'],
        types: ['core/labels', 'user_groups'],
    }
    const facets = await facetsAs(owner)
    const lists = { verbs: facets.verbs, types: facets.resourceTypes.map(({ type }) => type) }
    // The seed can have entries of its own
    for (const [key, values] of Object.entries(expected)) {
        const found = lists[key as keyof typeof expected]
        expect(found).toEqual(expect.arrayContaining(values))
        expect(found).toEqual([...new Set(found)].sort())
    }
    expect(await facetsAs(admin)).toEqual(facets)
})

test('a type has the words of its registration, or null', async () => {
    const owner = await clients.signIn('owner')
    await insert(owner, 'core/org_pkg_access', {
        id: newId(),
        user: owner.id,
        pkg: 'widgets',
        access: 'none',
    })
    await insert(owner, 'user_groups', { id: newId(), name: 'Named', description: '' })
    expect((await facetsAs(owner)).resourceTypes).toEqual(
        expect.arrayContaining([
            { type: 'core/org_pkg_access', name: 'Access to an app' },
            { type: 'user_groups', name: null },
        ])
    )
})

test.each<Role>(['member', 'guest'])('a %s gets no list', async role => {
    await expect(facetsAs(await clients.signIn(role))).rejects.toMatchObject({
        code: 'rejected',
        reason: 'not_allowed',
    })
})
