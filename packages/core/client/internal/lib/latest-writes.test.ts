import {
    createAuth,
    memoryStorage,
    STORAGE_TIMEOUT_MS,
    type TokenStorage,
} from '@ferrobase/client/auth'
import { latestWrites, READ_WAIT_MS } from '@tinycld/core/client/internal/lib/latest-writes'
import { expect, onTestFinished, test, vi } from 'vitest'

/** A store whose writes land only when the test says so. */
function slowStore() {
    const values = new Map<string, string | null>()
    const writes: { value: string | null; land: () => void; fail: () => void }[] = []
    return {
        values,
        writes,
        get: async (key: string) => values.get(key) ?? null,
        set: (key: string, value: string | null) =>
            new Promise<void>((resolve, reject) => {
                writes.push({
                    value,
                    land() {
                        values.set(key, value)
                        resolve()
                    },
                    fail: () => reject(new Error('locked')),
                })
            }),
    }
}

const turn = () => new Promise(resolve => setTimeout(resolve))

/** What `createAuth` of Ferrobase does with its store: when an older write of it lands late, it writes its last value. */
function storeOfAuth(storage: TokenStorage) {
    let last: string | null = null
    return {
        async set(value: string | null) {
            last = value
            await storage.set('token', value)
            if (last !== value) await storage.set('token', last)
        },
    }
}

async function landAll(store: ReturnType<typeof slowStore>) {
    let landed = 0
    while (landed < store.writes.length) {
        store.writes[landed]?.land()
        landed += 1
        await turn()
    }
}

test.each([
    ['a sign-in', 'T3'],
    ['a sign-out', null],
])('late writes of a replaced auth change nothing after %s', async (_name, last) => {
    const store = slowStore()
    const writes = latestWrites(store)
    const replaced = writes.open()
    const old = storeOfAuth(replaced.storage)
    void old.set('T1')
    void old.set('T2')

    replaced.retire()
    void storeOfAuth(writes.open().storage).set(last)
    // The writes of the old one land late: after the one of the new
    store.writes[2]?.land()
    await turn()
    await landAll(store)
    expect(store.values.get('token')).toBe(last)
})

test('an old write that lands late does not take the place of a newer one', async () => {
    const store = slowStore()
    const { storage } = latestWrites(store).open()
    const old = storage.set('token', 'old')
    const removal = storage.set('token', null)
    store.writes[1]?.land()
    await removal
    store.writes[0]?.land()
    await old
    expect(store.values.get('token')).toBe('old')
    // The store has the old token for a moment, but no reader gets it
    expect(await storage.get('token')).toBeNull()

    expect(store.writes).toHaveLength(3)
    store.writes[2]?.land()
    await turn()
    expect(store.values.get('token')).toBeNull()
    expect(store.writes).toHaveLength(3)
})

test('a read gives a value that the store has not saved, and later the one of the store', async () => {
    const store = slowStore()
    const { storage } = latestWrites(store).open()
    const write = storage.set('token', 'new')
    expect(await storage.get('token')).toBe('new')
    store.writes[0]?.fail()
    await expect(write).rejects.toThrow('locked')
    expect(await storage.get('token')).toBe('new')

    const again = storage.set('token', 'newer')
    store.writes[1]?.land()
    await again
    // Nothing of the token stays in this process once the store has it
    store.values.set('token', 'of the store')
    expect(await storage.get('token')).toBe('of the store')
})

/** A key store of Android: a read that runs when its item is written fails. A read ends only when the test says so. */
function keyStore() {
    const values = new Map<string, string>([['token', 'T1']])
    const reads: { end: () => void }[] = []
    const written: (string | null)[] = []
    return {
        values,
        reads,
        written,
        get: (key: string) =>
            new Promise<string | null>((resolve, reject) => {
                const before = written.length
                reads.push({
                    end() {
                        if (written.length === before) resolve(values.get(key) ?? null)
                        else reject(new Error('Empty key extracted!'))
                    },
                })
            }),
        set: async (key: string, value: string | null) => {
            written.push(value)
            if (value === null) values.delete(key)
            else values.set(key, value)
        },
    }
}

test('a write starts when the reads of its key have ended', async () => {
    const store = keyStore()
    const { storage } = latestWrites(store).open()
    const first = storage.get('token')
    const second = storage.get('token')
    // Two reads run together
    expect(store.reads).toHaveLength(2)

    const removal = storage.set('token', null)
    // A later read has the value of the write, with no read of the store
    expect(await storage.get('token')).toBeNull()
    expect(store.reads).toHaveLength(2)
    expect(store.written).toEqual([])

    store.reads[0]?.end()
    await expect(first).resolves.toBe('T1')
    await turn()
    expect(store.written).toEqual([])
    store.reads[1]?.end()
    await expect(second).resolves.toBe('T1')
    await removal
    expect(store.written).toEqual([null])
})

test('a read that fails holds no write back', async () => {
    const store = keyStore()
    const { storage } = latestWrites(store).open()
    const read = storage.get('token')
    // A write of the store that did not come through here
    store.written.push('other')
    const removal = storage.set('token', null)
    store.reads[0]?.end()
    await expect(read).rejects.toThrow('Empty key extracted!')
    await removal
    expect(store.values.has('token')).toBe(false)
})

test('a value that a newer write replaced during the wait does not reach the store', async () => {
    const store = keyStore()
    const { storage } = latestWrites(store).open()
    const read = storage.get('token')
    const old = storage.set('token', 'T2')
    const removal = storage.set('token', null)
    store.reads[0]?.end()
    await read
    await Promise.all([old, removal])
    expect(store.written).toEqual([null])
    // The store has the last value, so the next read is one of the store again
    void storage.get('token')
    expect(store.reads).toHaveLength(2)
})

/** A store whose reads never end, under fake timers. */
function hungReads() {
    vi.useFakeTimers()
    onTestFinished(() => {
        vi.useRealTimers()
    })
    const written: (string | null)[] = []
    const writes = latestWrites({
        get: () => new Promise<never>(() => {}),
        set: async (_key, value) => {
            written.push(value)
        },
    })
    return { writes, written }
}

test('a hung read of another auth holds a write back for READ_WAIT_MS only', async () => {
    const { writes, written } = hungReads()
    void writes.open().storage.get('token')
    const removal = writes.open().storage.set('token', null)
    await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1)
    expect(written).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await removal
    expect(written).toEqual([null])
    expect(READ_WAIT_MS).toBeLessThanOrEqual(STORAGE_TIMEOUT_MS / 2)
})

test('a sign-out with a hung read removes the token when Ferrobase gives the read up', async () => {
    const { writes, written } = hungReads()
    const { storage } = writes.open()
    const auth = createAuth({
        url: 'https://a.example.com',
        storage,
        plainStorage: memoryStorage(),
        fetch: async () => new Response('{}'),
    })

    const result = await auth.signOut()
    // The client runs the calls of one key of an `Auth` in order, so the removal waits for the whole time of the read
    await vi.advanceTimersByTimeAsync(STORAGE_TIMEOUT_MS - 1)
    expect(written).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await expect(result.storage).resolves.toMatchObject({ stored: true, error: null })
    expect(written).toEqual([null])
})

test('the keys do not know each other', async () => {
    const store = slowStore()
    const { storage } = latestWrites(store).open()
    void storage.set('first', 'a')
    expect(await storage.get('second')).toBeNull()
})
