import type { Tx } from 'ferrobase:server'
import { correctPlace, takePlace } from '@tinycld/core/server/internal/classifier/budget'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

interface Usage {
    id: string
    month: string
    cost_usd: number
    calls: number
}

/** The rows of `core/classifier_usage` only. */
function fakeTx() {
    const rows: Usage[] = []
    const tx = {
        find: async (_name: string, { where }: { where: { month: { _eq: string } } }) =>
            rows.filter(({ month }) => month === where.month._eq),
        get: async (_name: string, id: string) => rows.find(row => row.id === id) ?? null,
        async create(_name: string, values: Omit<Usage, 'id'>) {
            const row = { id: `usage of ${values.month}`, ...values }
            rows.push(row)
            return row
        },
        async update(_name: string, id: string, set: Partial<Usage>) {
            Object.assign(rows.find(row => row.id === id) ?? {}, set)
        },
    } as unknown as Tx
    return { tx, rows }
}

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 23, 59, 59) })
})
afterEach(() => {
    vi.useRealTimers()
})

test('the cost is corrected in the month that took the place, also when the month is over', async () => {
    const { tx, rows } = fakeTx()
    const place = await takePlace(tx, 2, 5)
    if (place === null) throw new Error('there was room')
    vi.setSystemTime(Date.UTC(2026, 11, 1))
    await takePlace(tx, 3, 5)
    await correctPlace(tx, place, 0.5)
    expect(rows).toMatchObject([
        { month: '2026-11', cost_usd: 0.5, calls: 1 },
        { month: '2026-12', cost_usd: 3, calls: 1 },
    ])
})

test('a place that is taken leaves less room, and a refused one changes nothing', async () => {
    const { tx, rows } = fakeTx()
    expect(await takePlace(tx, 3, 5)).not.toBeNull()
    expect(await takePlace(tx, 3, 5)).toBeNull()
    expect(rows).toMatchObject([{ cost_usd: 3, calls: 1 }])
    expect(await takePlace(tx, 2, 5)).not.toBeNull()
    expect(await takePlace(tx, 1, null)).not.toBeNull()
    expect(rows).toMatchObject([{ cost_usd: 6, calls: 3 }])
})

test('a budget of 0 has no room', async () => {
    const { tx, rows } = fakeTx()
    expect(await takePlace(tx, 0.0001, 0)).toBeNull()
    expect(rows).toEqual([])
})
