import type { AggregateDb } from 'ferrobase:server'
import { idPagesOf, idPartsOf, idsOf } from '@tinycld/core/server/internal/ids'
import { expect, test } from 'vitest'

interface Aggregate {
    where: { _and: readonly [{ id?: { _gt: string } }, { id: { _gte: string; _lte: string } }] }
    groupBy?: readonly string[]
}

/** `db.aggregate` over these ids, with the limit of the server: above 1,000 groups it fails. */
function fakeDb(ids: readonly string[]) {
    const aggregate = async (_collection: string, { where, groupBy }: Aggregate) => {
        const [given, range] = where._and
        const found = ids
            .filter(id => id >= range.id._gte && id <= range.id._lte && id > (given.id?._gt ?? ''))
            .sort()
        if (groupBy === undefined) {
            const values = { count: found.length, first: found[0], last: found.at(-1) }
            return [{ group: [], values }]
        }
        if (found.length > 1_000) throw new Error('too many groups')
        return found.map(id => ({ group: [id], values: {} }))
    }
    return { aggregate } as unknown as AggregateDb
}

const idOf = (index: number) => `01KD${String(index).padStart(22, '0')}`
const idsFrom = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => idOf(start + index))

async function all(parts: AsyncIterable<string[]>) {
    const found: string[][] = []
    for await (const part of parts) found.push(part)
    return found
}

test.each([0, 1, 1_000, 1_001, 25_000])('gives each of %s ids one time, in order', async count => {
    const ids = idsFrom(0, count)
    const parts = await all(idPartsOf(fakeDb(ids.toReversed()), 'core/labels', {}))
    expect(parts.flat()).toEqual(ids)
    expect(parts.every(({ length }) => length > 0 && length <= 1_000)).toBe(true)
    expect(await idsOf(fakeDb(ids), 'core/labels', {})).toEqual(ids)
})

test('gives ids that differ from the first character on', async () => {
    const ids = ['0'.repeat(26), ...idsFrom(0, 1_500), 'Z'.repeat(26)]
    expect(await idsOf(fakeDb(ids), 'core/labels', {})).toEqual(ids)
})

test('splits at each character that an id can have', async () => {
    const characters = [...'0123456789ABCDEFGHJKMNPQRSTVWXYZ']
    const ids = characters.flatMap(character =>
        Array.from(
            { length: 40 },
            (_, index) => `01KD${character}${String(index).padStart(21, '0')}`
        )
    )
    expect(await idsOf(fakeDb(ids), 'core/labels', {})).toEqual(ids)
})

test('gives pages of the ids after an id', async () => {
    const db = fakeDb(idsFrom(0, 2_500))
    const pages = await all(idPagesOf(db, 'core/labels', { after: idOf(99), size: 700 }))
    expect(pages.flat()).toEqual(idsFrom(100, 2_400))
    expect(pages.every(({ length }) => length <= 700)).toBe(true)
})
