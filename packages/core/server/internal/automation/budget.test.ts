import {
    type Budget,
    giveBack,
    hoursOf,
    takePlaces,
} from '@tinycld/core/server/internal/automation/budget'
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

const budget = (ofRule: number, ofPerson: number, name: Budget['name'] = 'email'): Budget => ({
    name,
    ofRule: { count: ofRule, reached: 'rule is full' },
    ofPerson: { count: ofPerson, reached: 'person is full' },
})

const step = (id: string, owner = 'ada', scope: 'personal' | 'org' = 'personal') => ({
    rule: { id, name: id, scope },
    owner: { id: owner, role: 'member' as const },
})

test('a place is free again one hour after its send', async () => {
    const { kv, values } = fakeKv()
    const take = (now: number) => takePlaces(kv, hoursOf(step('a'), budget(2, 2)), now)
    expect(await take(0)).toBeNull()
    expect(await take(1000)).toBeNull()
    expect(await take(HOUR_MS - 1)).toBe('rule is full')
    expect(await take(HOUR_MS)).toBeNull()
    expect(await take(HOUR_MS + 1)).toBe('rule is full')
    expect([...values.values()]).toEqual([
        [1000, HOUR_MS],
        [1000, HOUR_MS],
    ])
})

test('each rule and each kind of message has its own places', async () => {
    const { kv } = fakeKv()
    const take = (id: string, name: Budget['name']) =>
        takePlaces(kv, hoursOf(step(id), budget(1, 9, name)), 0)
    expect(await take('a', 'email')).toBeNull()
    expect(await take('b', 'email')).toBeNull()
    expect(await take('a', 'webhook')).toBeNull()
    expect(await take('a', 'email')).toBe('rule is full')
})

test('the personal rules of one person share the places of the person', async () => {
    const { kv, values } = fakeKv()
    const take = (...of: Parameters<typeof step>) =>
        takePlaces(kv, hoursOf(step(...of), budget(9, 2)), 0)
    expect(await take('a')).toBeNull()
    expect(await take('b')).toBeNull()
    expect(await take('c')).toBe('person is full')
    // It takes no place of the rule then
    expect(values.has('budget:email:rule:c')).toBe(false)
    expect(await take('d', 'eve')).toBeNull()
    expect(await take('e', 'ada', 'org')).toBeNull()
    expect(values.get('budget:email:person:ada')).toHaveLength(2)
})

test('a send that did not start gives back one place of the rule and of the person', async () => {
    const { kv, values } = fakeKv()
    const hours = hoursOf(step('a'), budget(3, 3))
    for (const now of [5, 5, 6]) await takePlaces(kv, hours, now)
    await giveBack(kv, hours, 5)
    expect([...values.values()]).toEqual([
        [5, 6],
        [5, 6],
    ])
    expect(await takePlaces(kv, hours, 7)).toBeNull()
})
