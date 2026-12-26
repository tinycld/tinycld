import { connect, newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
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
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { syncUrl } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

const address = 'core/terms_decisions'

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
    server: 'server/index.ts',
    client: { slots: { 'core.terms': 'terms' } },
})
`
// The one module for the client and the server
const TERMS = `
import type { PackageTerms } from '@tinycld/core/shared/lib/terms'
export default { version: '2', body: 'You agree to feed the widgets.' } satisfies PackageTerms
`
// The other names are for the tests: an accepted package takes no more decisions
const SERVER = `
import { provideTerms } from '@tinycld/core/server/terms/registry'
import terms from '../terms'
provideTerms('widgets', terms)
for (const name of ['shop', 'stock', 'tools', 'cogs', 'forge', 'depot']) provideTerms(name, { version: '2' })
`
const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    const owner = await ctx.users.get('user@tinycld.org')
    await ctx.put('core/terms_decisions', {
        id: ctx.id('declined'),
        package: 'widgets',
        terms_version: '2',
        decision: 'declined',
        user: owner.id,
    })
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient

const decisionOf = (user: Client, values: Row = {}) => ({
    id: newId(),
    package: 'shop',
    terms_version: '2',
    decision: 'accepted',
    user: user.id,
    ...values,
})

let accepted: ReturnType<typeof decisionOf>
let declined: ReturnType<typeof decisionOf>

beforeAll(async () => {
    app = makeScratchApp({
        'manifest.ts': MANIFEST,
        'terms.ts': TERMS,
        'server/index.ts': SERVER,
        'seed.ts': SEED,
    })
    addPage(app)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
    declined = await insert(owner, address, decisionOf(owner, { decision: 'declined' }))
    accepted = await insert(owner, address, decisionOf(owner))
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const ofPackage = async (client: Client, name: string) =>
    (await rows(client, address))
        .filter(row => row.package === name)
        .sort((a, b) => Number(a.decided_at) - Number(b.decided_at))

const refused = (reason: string) => ({ code: 'rejected', reason })

describe('the rules', () => {
    test('an owner and an admin read each decision and who made it', async () => {
        for (const client of [owner, admin]) {
            expect(await ofPackage(client, 'shop')).toEqual(
                [declined, accepted].map(row => expect.objectContaining(row))
            )
        }
    })

    // Each client must know which package is open, and not who opened it
    test('a member and a guest read only an accepted decision, without its user', async () => {
        for (const client of [member, guest]) {
            const { user, ...open } = accepted
            const found = await ofPackage(client, 'shop')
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
        const long: Row[] = [{ package: 'x'.repeat(401) }, { terms_version: 'x'.repeat(51) }]
        for (const values of long) {
            const [field] = Object.keys(values)
            await expect(insert(owner, address, decisionOf(owner, values))).rejects.toMatchObject({
                code: 'invalid_row',
                field,
            })
        }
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

describe('the hook', () => {
    test('refuses a package that declares no terms, and a version that is not the present one', async () => {
        for (const decision of ['accepted', 'declined']) {
            const ghost = decisionOf(owner, { package: 'ghost', decision })
            await expect(insert(owner, address, ghost)).rejects.toMatchObject(
                refused('unknown_package')
            )
            const old = decisionOf(owner, { package: 'tools', terms_version: '1', decision })
            await expect(insert(owner, address, old)).rejects.toMatchObject(refused('not_current'))
        }
        expect(await ofPackage(owner, 'ghost')).toEqual([])
        expect(await ofPackage(owner, 'tools')).toEqual([])
    })

    test('takes no decision back after an acceptance of the present version', async () => {
        for (const decision of ['accepted', 'declined']) {
            await expect(
                insert(owner, address, decisionOf(owner, { decision }))
            ).rejects.toMatchObject(refused('already_accepted'))
        }
    })

    test('takes one of two acceptances that come at the same time', async () => {
        const other = await clients.signIn('owner')
        const answers = await Promise.allSettled(
            [owner, other].map(client =>
                insert(client, address, decisionOf(client, { package: 'cogs' }))
            )
        )
        const failures = answers.flatMap(answer =>
            answer.status === 'rejected' ? [answer.reason] : []
        )
        expect(failures).toEqual([expect.objectContaining(refused('already_accepted'))])
        expect(await ofPackage(owner, 'cogs')).toHaveLength(1)
    })

    test('gives the time itself, and not the one of the client', async () => {
        const before = await server.clock.advance(0)
        for (const decided_at of [1, before + 3_600_000, null]) {
            const values = { package: 'depot', decision: 'declined', decided_at }
            await insert(owner, address, decisionOf(owner, values))
        }
        // Node's: a write of a client gets the real time, and the clock of a test server is some milliseconds behind it
        // (Ferrobase G142)
        const after = Date.now()
        const found = await ofPackage(owner, 'depot')
        expect(found).toHaveLength(3)
        for (const { decided_at } of found) {
            expect(decided_at).toBeGreaterThanOrEqual(before)
            // Each one is at least 1 ms after the one before
            expect(decided_at).toBeLessThanOrEqual(after + 2)
        }
    })

    test('gives decisions of one write times in their order', async () => {
        const sent = ['declined', 'declined', 'accepted'].map(decision =>
            decisionOf(owner, { package: 'forge', decision })
        )
        await owner.connection.write(
            sent.map(row => ({ op: 'insert' as const, collection: address, row })),
            { jsonFields: new Set() }
        )
        const found = await ofPackage(owner, 'forge')
        expect(found.map(({ id }) => id)).toEqual(sent.map(({ id }) => id))
        expect(new Set(found.map(({ decided_at }) => decided_at)).size).toBe(3)
    })
})

test('the seed of a package writes a decision, and a second run changes nothing', async () => {
    const [decision, ...others] = await ofPackage(owner, 'widgets')
    expect(others).toEqual([])
    expect(decision).toMatchObject({
        terms_version: '2',
        decision: 'declined',
        decided_at: expect.any(Number),
    })
    app.seed('twice')
    expect(() => app.seed('twice')).not.toThrow()
})
