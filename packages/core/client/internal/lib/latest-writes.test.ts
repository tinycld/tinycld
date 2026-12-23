import type { TokenStorage } from '@ferrobase/client/auth'
import { latestWrites } from '@tinycld/core/client/internal/lib/latest-writes'
import { expect, test } from 'vitest'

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

test('the keys do not know each other', async () => {
    const store = slowStore()
    const { storage } = latestWrites(store).open()
    void storage.set('first', 'a')
    expect(await storage.get('second')).toBeNull()
})
