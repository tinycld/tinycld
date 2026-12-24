import { giveTurnBack, OF_PERSON, takeTurn } from '@tinycld/core/server/internal/classifier/limits'
import { expect, test } from 'vitest'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

type Kv = Parameters<typeof takeTurn>[0]

function fakeKv() {
    const values = new Map<string, unknown>()
    const kv = {
        get: async (key: string) => values.get(key) ?? null,
        set: async (key: string, value: unknown) => {
            values.set(key, value)
            return true
        },
    } as unknown as Kv
    return { kv, values }
}

let made = 0
/** As long as the id of a row. */
const newRequest = () => String(made++).padStart(26, '0')

/** How many of `count` classifications at one time get a turn. */
async function turns(kv: Kv, user: string, now: number, count: number) {
    let taken = 0
    for (let turn = 0; turn < count; turn++) {
        if (await takeTurn(kv, user, newRequest(), now)) taken++
    }
    return taken
}

test('the limits are 200 in an hour and 1,000 in a day', () => {
    expect(OF_PERSON).toEqual({ hour: 200, day: 1_000 })
})

test('a person has the turns of an hour in each 60 minutes, and those of a day in each 24 hours', async () => {
    const { kv, values } = fakeKv()
    const start = Date.UTC(2026, 11, 1, 0, 30)
    expect(await turns(kv, 'a', start, 250)).toBe(200)
    // A new hour of the clock is no new start
    expect(await turns(kv, 'a', start + 59 * MINUTE, 250)).toBe(0)
    expect(await turns(kv, 'b', start, 1)).toBe(1)
    for (const hour of [1, 2, 3, 4]) {
        expect(await turns(kv, 'a', start + hour * HOUR, 250)).toBe(200)
    }
    expect(await turns(kv, 'a', start + 5 * HOUR, 1)).toBe(0)
    // `kv` takes 64 KiB for a value
    for (const value of values.values()) expect(JSON.stringify(value).length).toBeLessThan(48_000)
    // The turns of the first hour are free again
    expect(await turns(kv, 'a', start + 24 * HOUR, 250)).toBe(200)
})

test('a request has one turn, and gives it back when it was not made', async () => {
    const { kv } = fakeKv()
    expect(await turns(kv, 'a', 0, 199)).toBe(199)
    expect(await takeTurn(kv, 'a', 'one', 0)).toBe(true)
    // Also at the limit
    expect(await takeTurn(kv, 'a', 'one', 0)).toBe(true)
    expect(await takeTurn(kv, 'a', 'two', 0)).toBe(false)
    await giveTurnBack(kv, 'a', 'two')
    expect(await takeTurn(kv, 'a', 'two', 0)).toBe(false)
    await giveTurnBack(kv, 'a', 'one')
    expect(await takeTurn(kv, 'a', 'two', 0)).toBe(true)
    await giveTurnBack(kv, 'nobody', 'one')
})
