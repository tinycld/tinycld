import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { testRows } from '@tinycld/core/server/internal/test-storage-rows'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

type Page = Rpc['core.storageUseByUser']['result']
type Cursor = NonNullable<Page['next']>

const MAX = Number.MAX_SAFE_INTEGER

// The server keeps its data here
const directory = mkdtempSync(join(tmpdir(), 'tinycld-use-by-user-'))
const { run, count, addUser } = testRows(directory)

let server: TestServer
let clients: ReturnType<typeof testClients>
const users = {} as Record<'owner' | 'admin' | 'member' | 'guest', SignedInClient>
/** The users that are there before each test. They use no storage. */
let accounts: string[] = []

beforeAll(async () => {
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startCoreServer()
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
        users[role] = await clients.signIn(role)
    }
    accounts = (await rows(users.owner, 'users')).map(({ id }) => String(id))
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    rmSync(directory, { recursive: true, force: true })
})

beforeEach(() =>
    run(database => {
        const added = 'DELETE FROM users WHERE id NOT IN (SELECT value FROM json_each(?))'
        database.prepare(added).run(JSON.stringify(accounts))
        database.exec('DELETE FROM core_storage_usage')
    })
)

const pageAs = async ({ connection }: SignedInClient, args: unknown) =>
    (await connection.call('core.storageUseByUser', args)) as Page

const pageOf = (limit: number, after?: Cursor) =>
    pageAs(users.owner, after === undefined ? { limit } : { after, limit })

/** A user with this use, in one package. */
function addUse(name: string, bytes: number, rest: Parameters<typeof addUser>[0] = {}) {
    const id = addUser({ name, ...rest })
    if (bytes > 0) count(bytes, id)
    return id
}

const namesOf = ({ users: list }: Page) => list.map(({ name }) => name)

/** All users, read in pages of `limit`. */
async function walk(limit: number) {
    const found: Page['users'] = []
    let after: Cursor | undefined
    do {
        const page = await pageOf(limit, after)
        expect(page.users.length).toBeLessThanOrEqual(limit)
        found.push(...page.users)
        after = page.next ?? undefined
    } while (after !== undefined)
    return found
}

describe('the order', () => {
    test('is the largest use first, with the sum over all packages', async () => {
        const two = addUse('Two Packages', 4)
        count(3, two, 'gadgets')
        addUse('One Package', 5)
        const page = await pageOf(2)
        expect(page.users).toEqual([
            { id: two, name: 'Two Packages', email: null, disabled: false, bytes: 7 },
            expect.objectContaining({ name: 'One Package', bytes: 5 }),
        ])
    })

    test('has the names of an equal use from A to Z, with no difference for a capital', async () => {
        for (const name of ['carol', 'Bob', 'alice', 'Dave']) addUse(name, 5)
        expect(namesOf(await pageOf(4))).toEqual(['alice', 'Bob', 'carol', 'Dave'])
    })

    test('takes the email for a user with no name, as the screen shows it', async () => {
        addUse('carol', 5)
        addUse('', 5, { email: 'bob@widgets.test' })
        addUse('alice', 5, { email: 'z@widgets.test' })
        const { users: list } = await pageOf(3)
        expect(list.map(({ name, email }) => name || email)).toEqual([
            'alice',
            'bob@widgets.test',
            'carol',
        ])
    })

    test('has the ids for an equal use and an equal name', async () => {
        const ids = ['3', '1', '2'].map(end => `01JF8Z1Q0Q4W7N2C1H9K3B6D5${end}`)
        for (const id of ids) addUse('Same Name', 5, { id })
        const { users: list } = await pageOf(3)
        expect(list.map(({ id }) => id)).toEqual([...ids].sort())
    })
})

describe('who is in the list', () => {
    test('each user who is not deleted, also one with 0 bytes', async () => {
        const none = addUse('No Storage', 0)
        const zero = addUse('Zero', 0)
        count(0, zero)
        const found = await walk(3)
        expect(found.map(({ id }) => id).sort()).toEqual([...accounts, none, zero].sort())
        expect(new Set(found.map(({ bytes }) => bytes))).toEqual(new Set([0]))
    })

    test('a disabled user is in the list with a mark, and a deleted user is not', async () => {
        const disabled = addUse('Disabled', 9, { disabled: true })
        const deleted = addUse('Deleted', 8, { disabled: true, deleted: true })
        addUse('Active', 7)
        const found = await walk(100)
        expect(found.slice(0, 2)).toEqual([
            { id: disabled, name: 'Disabled', email: null, disabled: true, bytes: 9 },
            expect.objectContaining({ name: 'Active', disabled: false }),
        ])
        expect(found.map(({ id }) => id)).not.toContain(deleted)
    })

    test('the total of a package belongs to no user', async () => {
        count(100, null)
        const found = await walk(100)
        expect(found.filter(({ bytes }) => bytes > 0)).toEqual([])
    })

    test('a sum that is too large to read stops at the largest number', async () => {
        const full = addUse('Full', MAX)
        count(MAX, full, 'gadgets')
        const first = await pageOf(1)
        expect(first.users).toEqual([expect.objectContaining({ id: full, bytes: MAX })])
        const after = first.next ?? expect.fail('no next page')
        expect((await pageOf(100, after)).users.map(({ id }) => id).sort()).toEqual(
            [...accounts].sort()
        )
    })
})

describe('the pages', () => {
    test.each([
        1, 2, 3,
    ])('pages of %i have each user one time, over equal bytes and names', async limit => {
        const same = Array.from({ length: 5 }, () => addUse('Same Name', 5))
        const other = [addUse('same name', 5), addUse('Zoe', 5), addUse('Ann', 6)]
        const inPages = await walk(limit)
        expect(inPages).toEqual(await walk(100))
        expect(inPages.map(({ id }) => id).sort()).toEqual([...accounts, ...same, ...other].sort())
    })

    test('the last page has no next one, also when it is full', async () => {
        const total = accounts.length
        expect((await pageOf(total)).next).toBeNull()
        expect((await pageOf(total + 1)).next).toBeNull()
        const { next } = await pageOf(total - 1)
        const last = await pageOf(1, next ?? undefined)
        expect(last.users).toHaveLength(1)
        expect(last.next).toBeNull()
    })

    test('a change between two pages does not repeat or skip a user who did not change', async () => {
        const [first, , third] = ['A', 'B', 'C', 'D'].map((name, index) =>
            addUse(name, 100 - index)
        )
        const page = await pageOf(2)
        expect(namesOf(page)).toEqual(['A', 'B'])
        // One more user before the place of the next page, and one less
        addUse('New', 200)
        run(database =>
            database.prepare('DELETE FROM core_storage_usage WHERE user = ?').run(first ?? '')
        )
        const next = await pageOf(2, page.next ?? undefined)
        expect(namesOf(next)).toEqual(['C', 'D'])
        expect(next.users[0]?.id).toBe(third)
    })

    test('the user at the end of a page can go away before the next page', async () => {
        const [, second] = ['A', 'B', 'C'].map((name, index) => addUse(name, 100 - index))
        const page = await pageOf(2)
        run(database => database.prepare('DELETE FROM users WHERE id = ?').run(second ?? ''))
        expect(namesOf(await pageOf(1, page.next ?? undefined))).toEqual(['C'])
    })
})

describe('the caller', () => {
    test.each(['owner', 'admin'] as const)('an %s gets the list', async role => {
        addUse('Ann', 5)
        expect(namesOf(await pageAs(users[role], { limit: 1 }))).toEqual(['Ann'])
    })

    // A call that is not correct gets the same answer: it must not tell more
    test.each(['member', 'guest'] as const)('a %s is refused', async role => {
        for (const args of [{ limit: 1 }, null]) {
            await expect(pageAs(users[role], args)).rejects.toMatchObject({
                code: 'rejected',
                reason: 'not_allowed',
            })
        }
    })
})

describe('an organization that is too large for the list', () => {
    const tooMany = { code: 'rejected', reason: 'too_many_users' }

    /** Each user has one counter of 1 byte when `deleted` is 1. */
    const addMany = (count: number, deleted: 0 | 1) =>
        run(database => {
            const add = `INSERT INTO users (id, role, disabled, deleted)
                WITH RECURSIVE number (n) AS (
                    SELECT 1 UNION ALL SELECT n + 1 FROM number WHERE n < ?
                )
                SELECT printf('01JF8Z1Q0Q4W7N2C1H9K%06d', n), 'member', ?, ? FROM number`
            database.prepare(add).run(count, deleted, deleted)
            if (deleted === 0) return
            database.exec(`INSERT INTO core_storage_usage (id, entry, package, user, bytes)
                SELECT id, 'widgets:' || id, 'widgets', id, 1 FROM users WHERE deleted = 1`)
        })

    test('gets a refusal and never a part of the list', async () => {
        addMany(20_000 - accounts.length, 0)
        expect((await pageOf(1)).users).toHaveLength(1)
        addUser({ name: 'One More' })
        await expect(pageOf(1)).rejects.toMatchObject(tooMany)
    })

    // Each of them takes memory for its sum
    test('counts the deleted users who still have a counter', async () => {
        addMany(20_001, 1)
        await expect(pageOf(1)).rejects.toMatchObject(tooMany)
    })
})

const cursor = { bytes: 5, name: 'Ann', id: '01JF8Z1Q0Q4W7N2C1H9K3B6D51' }

test.each([
    ['no arguments', null],
    ['no limit', {}],
    ['a limit of 0', { limit: 0 }],
    ['a limit of 101', { limit: 101 }],
    ['a limit that is not whole', { limit: 1.5 }],
    ['a limit that is a text', { limit: '5' }],
    ['a cursor that is null', { limit: 5, after: null }],
    ['a cursor with no id', { limit: 5, after: { bytes: 5, name: 'Ann' } }],
    ['a cursor with a text for the bytes', { limit: 5, after: { ...cursor, bytes: '5' } }],
    ['a cursor with a name that is not a text', { limit: 5, after: { ...cursor, name: [] } }],
])('refuses %s', async (_case, args) => {
    await expect(pageAs(users.owner, args)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'bad_arguments',
    })
})

test('takes a cursor of a user who never was there', async () => {
    addUse('Ann', 6)
    addUse('Bob', 4)
    expect(namesOf(await pageOf(1, cursor))).toEqual(['Bob'])
})
