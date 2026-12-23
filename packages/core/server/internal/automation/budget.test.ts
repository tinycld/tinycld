import { giveBack, takeBudget } from '@tinycld/core/server/internal/automation/budget'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { expect, test } from 'vitest'

const HOUR_MS = 60 * 60 * 1000

function fakeKv() {
    const values = new Map<string, unknown>()
    const kv = {
        get: async (key: string) => values.get(key) ?? null,
        set: async (key: string, value: unknown) => {
            values.set(key, value)
            return true
        },
    } as unknown as EngineServer['kv']
    return { kv, values }
}

test('a place is free again one hour after its send', async () => {
    const { kv, values } = fakeKv()
    const take = (now: number) => takeBudget(kv, 'email', 'rule', 2, now)
    expect(await take(0)).toBe(true)
    expect(await take(1000)).toBe(true)
    expect(await take(HOUR_MS - 1)).toBe(false)
    expect(await take(HOUR_MS)).toBe(true)
    expect(await take(HOUR_MS + 1)).toBe(false)
    expect([...values.values()]).toEqual([[1000, HOUR_MS]])
})

test('each rule and each kind of message has its own places', async () => {
    const { kv } = fakeKv()
    expect(await takeBudget(kv, 'email', 'rule', 1, 0)).toBe(true)
    expect(await takeBudget(kv, 'email', 'other', 1, 0)).toBe(true)
    expect(await takeBudget(kv, 'webhook', 'rule', 1, 0)).toBe(true)
    expect(await takeBudget(kv, 'email', 'rule', 1, 0)).toBe(false)
})

test('a send that did not start gives back one place', async () => {
    const { kv, values } = fakeKv()
    for (const now of [5, 5, 6]) await takeBudget(kv, 'email', 'rule', 3, now)
    await giveBack(kv, 'email', 'rule', 5)
    expect([...values.values()]).toEqual([[5, 6]])
    expect(await takeBudget(kv, 'email', 'rule', 3, 7)).toBe(true)
})
