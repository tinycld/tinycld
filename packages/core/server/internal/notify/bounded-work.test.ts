import type { Tx } from 'ferrobase:server'
import { bindComments, type CommentHooks } from '@tinycld/core/server/comments'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { readOwn } from '@tinycld/core/server/internal/notify/own-request'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { commentProblem, parseMentions } from '@tinycld/core/shared/lib/comments'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// How much a hook reads of what a client sent. A hook has little time, and a write fails when its hooks use
// all of it. So these tests count the work, and a refusal alone is not sufficient.

provideNotificationKinds('gizmos', [
    {
        package: 'gizmos',
        type: 'comment_mention',
        access: 'record',
        isMutable: true,
        canRead: async () => true,
    },
])

const ids = (count: number) =>
    Array.from(
        { length: count },
        (_, index) => `01JGFJJZ0000000000000${String(index).padStart(5, '0')}`
    )
const [ANN, BO] = ids(2)

/** Each user is there, and no row is stored. */
function fakeDb() {
    type Query = {
        where?: { id?: { _in: string[] }; _and?: { id?: { _in: string[] } }[] }
        groupBy?: string[]
    }
    const aggregate = async (address: string, { where, groupBy }: Query) => {
        if (address !== 'users') return groupBy ? [] : [{ group: [], values: { comments: 0 } }]
        const found = where?.id?._in ?? where?._and?.[0].id?._in ?? []
        return found.map(id => ({
            group: groupBy?.includes('name') ? [id, 'Ann Lee'] : [id],
            values: { rows: 1 },
        }))
    }
    const get = async (_address: string, id: string) => ({ id, name: 'Ann Lee' })
    return { aggregate, get, find: async () => [], create: vi.fn() }
}

const warn = vi.fn()
const enqueue = vi.fn()
const limit = vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterMs: 0 }))

const notifyServer = {
    jobs: { define: () => {}, enqueue },
    log: { warn, error: () => {} },
    newId: () => 'key',
    push: {},
} as unknown as NotifyServer
const notifications = bindNotifications(notifyServer, 'gizmos')

type Hook = (context: object) => Promise<void>

/** The hooks that `bindComments` registers for the comments. */
function commentHooks() {
    const hooks = new Map<string, Hook>()
    const before = (address: string, operation: string, run: Hook) =>
        hooks.set(`${operation} ${address}`, run)
    bindComments(
        {
            cron: { schedule: () => {} },
            hooks: { before } as unknown as CommentHooks,
            kv: { limit },
            reject: (code, message) => Object.assign(new Error(message), { code }),
            notifications,
        },
        {
            collection: 'gizmos/comments',
            target: { collection: 'gizmos/orders', field: 'order' },
            type: 'comment_mention',
            pathOf: () => '/a/gizmos',
        } as unknown as Parameters<typeof bindComments>[1]
    )
    return hooks
}

function create(body: string) {
    const record = { id: 'c1', order: 'o1', parent_id: null, body, author: ANN, author_name: null }
    const context = { record, user: { id: ANN }, authority: 'user', db: fakeDb() }
    return commentHooks().get('create gizmos/comments')?.(context)
}

function saveSharedText(body: string, oldBody: string | null = null) {
    const db = fakeDb()
    const record = { collection: 'gizmos/orders', id: 'o1' }
    const saved = notifications.notifyMentions(db as unknown as Tx, {
        type: 'comment_mention',
        comment: { ...record, body, author: null, authorName: null },
        target: record,
        path: '/a/gizmos',
        isOfServer: true,
        oldBody,
    })
    return { saved, db }
}

/** The texts that the parser of the mentions got. */
let parsed: string[]
/** The characters that a loop over a text gave. */
let looked: number

beforeEach(() => {
    vi.clearAllMocks()
    parsed = []
    looked = 0
    const matchAll = String.prototype.matchAll
    vi.spyOn(String.prototype, 'matchAll').mockImplementation(function (this: string, pattern) {
        parsed.push(String(this))
        return matchAll.call(this, pattern as RegExp)
    })
    const iterator = String.prototype[Symbol.iterator]
    vi.spyOn(String.prototype, Symbol.iterator).mockImplementation(function* (this: string) {
        for (const all = iterator.call(this); ; looked += 1) {
            const { done, value } = all.next()
            if (done) return undefined
            yield value
        }
    })
})
afterEach(() => vi.restoreAllMocks())

test('a comment far over its limit is refused with no parse, and with the text for the user', async () => {
    const text = 'A comment has at most 4,000 characters.'
    expect(commentProblem('[[@a]]'.repeat(170_000))).toBe(text)
    await expect(create('[[@a]]'.repeat(170_000))).rejects.toThrow(text)
    expect(parsed).toEqual([])
    expect(looked).toBeLessThan(200)
})

test('the text of a comment is parsed one time for the check, the mentions and the preview', async () => {
    const body = `Look [[@${BO}|Bo]], and [[@${ANN}|Ann]]`
    await create(body)
    expect(enqueue).toHaveBeenCalledOnce()
    const [, { request }] = enqueue.mock.calls[0]
    expect(request.body).toBe('Look @Ann Lee, and @Ann Lee')
    expect(parsed).toEqual([body])
})

test('the preview reads only the start of a long text', async () => {
    const { saved } = saveSharedText(`[[@${BO}|Bo]] ${'a '.repeat(40_000)}`)
    await saved
    const [, { request }] = enqueue.mock.calls[0]
    expect(request.body).toHaveLength(200)
    expect(looked).toBeLessThan(5000)
})

test('a preview with characters that nobody sees ends too, and says that there is more', async () => {
    const { saved } = saveSharedText(`[[@${BO}|Bo]]${'\u202e'.repeat(50_000)}the end`)
    await saved
    const [, { request }] = enqueue.mock.calls[0]
    expect(request.body).toBe('@Ann Lee…')
    expect(looked).toBeLessThan(5000)
})

test('only the start of a very long shared text is read for mentions, and the save works', async () => {
    const long = `[[@${BO}|Bo]] ${'a'.repeat(100_000)} [[@${ANN}|Ann]]`
    const { saved, db } = saveSharedText(long)
    await saved
    expect(db.create.mock.calls.map(([, { mentioned_user }]) => mentioned_user)).toEqual([BO])
    expect(parsed.map(({ length }) => length)).toEqual([100_000])
    expect(warn).toHaveBeenCalledOnce()
    const [, , fields] = warn.mock.calls[0]
    expect(fields).toEqual({ collection: 'gizmos/orders', id: 'o1', length: long.length })

    // The text was as long before, so each later save has no new line in the log
    await saveSharedText(`${long}!`, long).saved
    expect(warn).toHaveBeenCalledOnce()
    parsed = []
    parseMentions(long)
    expect(parsed.map(({ length }) => length)).toEqual([100_000])
})

/** Counts the values that `readOwn` takes from the details. */
function counted(details: Record<string, unknown>) {
    const read = vi.fn()
    const proxy = new Proxy(details, {
        get(target, name) {
            read()
            return Reflect.get(target, name)
        },
    })
    return { proxy, read }
}

const own = { package: 'gizmos', type: 'gizmos_ready', title: 'Ready' }
const names = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`n${index}`, 1]))

test('an own notification with too many or too large details is refused after a short look', () => {
    expect(readOwn({ ...own, details: names(100) })).toMatchObject({ details: names(100) })
    const stringify = vi.spyOn(JSON, 'stringify')
    const many = counted(names(20_000))
    expect(readOwn({ ...own, details: many.proxy })).toBe('large_details')
    expect(many.read.mock.calls.length).toBeLessThanOrEqual(101)
    const large = counted(Object.fromEntries(ids(90).map(id => [id, 'x'.repeat(4000)])))
    expect(readOwn({ ...own, details: large.proxy })).toBe('large_details')
    expect(large.read.mock.calls.length).toBeLessThanOrEqual(4)
    expect(stringify).not.toHaveBeenCalled()
    expect(looked).toBe(0)
})

test('an own notification with many unknown names is refused after a short look', () => {
    const wrong = counted({ ...names(20_000), ...own })
    expect(readOwn(wrong.proxy)).toBeNull()
    const record = counted(names(20_000))
    expect(readOwn({ ...own, record: record.proxy })).toBeNull()
    expect(wrong.read.mock.calls.length + record.read.mock.calls.length).toBeLessThanOrEqual(30)
})
