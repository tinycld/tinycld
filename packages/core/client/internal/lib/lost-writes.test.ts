// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { createLiveQueryCollection } from '@tanstack/db'
import { lostRowsOf, readLostRows } from '@tinycld/core/client/internal/lib/lost-writes'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { atomic, performMutations } from '@tinycld/core/client/lib/mutations'
import {
    insert,
    remove,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

/** Takes the place of the next write of the client itself, below all that the app adds to a write. */
const network = vi.hoisted(() => ({
    loseNext: undefined as ((send: () => Promise<void>) => Promise<void>) | undefined,
}))
vi.mock('@ferrobase/client', async importOriginal => {
    const client = await importOriginal<typeof import('@ferrobase/client')>()
    const connect = (options: Parameters<typeof client.connect>[0]) => {
        const connection = client.connect(options)
        const { write } = connection
        connection.write = (...args) => {
            const { loseNext } = network
            network.loseNext = undefined
            const send = () => write(...args)
            return loseNext ? loseNext(send) : send()
        }
        return connection
    }
    return { ...client, connect }
})

let server: TestServer
let clients: ReturnType<typeof testClients>
let other: SignedInClient
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    other = await clients.signIn('admin')
})

afterAll(() => {
    clients?.close()
    server?.stop()
})

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})

afterEach(() => db.close())

/** Three groups, and a page that shows them. */
async function openGroups() {
    const names = Object.fromEntries(['a', 'b', 'c'].map(key => [key, newId()]))
    const [first, second, third] = Object.values(names)
    for (const id of [first, second]) await insert(other, 'user_groups', { id, name: `Old ${id}` })
    const groups = db.context.collection({ collection: ferrobaseSchema.user_groups })
    const page = createLiveQueryCollection({ query: q => q.from({ group: groups }) })
    await page.toArrayWhenReady()
    return { groups, changed: first, removed: second, added: third }
}

/** Runs `write` with no answer, and gives the error that the caller gets. */
async function loseAnswer(isStored: boolean, write: () => ReturnType<typeof atomic>) {
    network.loseNext = async send => {
        if (isStored) await send()
        throw new FerrobaseError('unknown_outcome', 'the write may or may not be stored')
    }
    const save = performMutations(function* () {
        yield write()
    })
    return save.then(
        () => {
            throw new Error('the write got an answer')
        },
        (error: unknown) => error
    )
}

/** What the look tells for each row, by its id. */
const outcomesOf = (error: unknown) =>
    readLostRows(lostRowsOf(error), async outcomes =>
        Object.fromEntries([...outcomes].map(([{ id }, outcome]) => [id, outcome]))
    )

test.each([
    { isStored: true, outcome: 'taken' },
    { isStored: false, outcome: 'notTaken' },
])('the look tells what became of each row of an atomic write: $outcome', async given => {
    const { groups, changed, removed, added } = await openGroups()
    const error = await loseAnswer(given.isStored, () =>
        atomic(() => {
            groups.insert({ id: added, name: `New ${added}` })
            groups.update(changed, draft => {
                draft.name = `New ${changed}`
            })
            groups.delete(removed)
        })
    )
    expect(await outcomesOf(error)).toEqual({
        [added]: given.outcome,
        [changed]: given.outcome,
        [removed]: given.outcome,
    })
})

test('a row that another person changed or removed since is told as changed', async () => {
    const { groups, changed, removed } = await openGroups()
    const error = await loseAnswer(true, () =>
        atomic(() => {
            for (const id of [changed, removed])
                groups.update(id, draft => {
                    draft.name = `New ${id}`
                })
        })
    )
    await update(other, 'user_groups', changed, { name: `Theirs ${changed}` })
    await remove(other, 'user_groups', removed)
    expect(await outcomesOf(error)).toEqual({ [changed]: 'changed', [removed]: 'changed' })
})

test('a lost write belongs to its own error only', async () => {
    const { groups, changed } = await openGroups()
    const error = await loseAnswer(false, () =>
        groups.update(changed, draft => {
            draft.name = `New ${changed}`
        })
    )
    expect(lostRowsOf(error).map(({ id }) => id)).toEqual([changed])
    expect(lostRowsOf(new FerrobaseError('unknown_outcome', 'Another one'))).toEqual([])
})
