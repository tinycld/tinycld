import { type AskIds, idParts } from '@tinycld/core/server/internal/notify/bounded-ids'
import { expect, test } from 'vitest'

/** Rows that change after the read with this number, from 1. */
function rowsOf(ids: string[], changes: Record<number, string[]> = {}) {
    let stored = [...ids].sort()
    let reads = 0
    const ask: AskIds = async (ranges, { groupBy }) => {
        const found = stored.filter(id =>
            ranges.every(range => id >= range.id._gte && id < range.id._lt)
        )
        reads += 1
        stored = changes[reads] ?? stored
        if (groupBy !== undefined) return found.map(id => ({ group: [id], values: { rows: 1 } }))
        const [first = null, last = null] = [found[0], found.at(-1)]
        return [{ group: [], values: { rows: found.length, first, last } }]
    }
    return ask
}

async function partsOf(ask: AskIds, most: number) {
    const parts: string[][] = []
    for await (const part of idParts(ask, most)) parts.push(part)
    return parts
}

test('gives each id one time, in parts that are not too large', async () => {
    // Each id has the same length, as a ULID
    const ids = ['01A0', '01B0', '01BA', '01BB', '7Z00', '7ZZZ']
    const parts = await partsOf(rowsOf(ids), 2)
    expect(parts.flat().sort()).toEqual(ids)
    for (const { length } of parts) expect(length).toBeLessThanOrEqual(2)
})

test('gives no part for no rows', async () => {
    expect(await partsOf(rowsOf([]), 2)).toEqual([])
})

test('gives no empty part when the rows go away after the count', async () => {
    expect(await partsOf(rowsOf(['01A'], { 1: [] }), 2)).toEqual([])
})
