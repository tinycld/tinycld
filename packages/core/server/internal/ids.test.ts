import type { AggregateDb } from 'ferrobase:server'
import {
    type DatedId,
    datedPartsOf,
    idPagesOf,
    idPartsOf,
    idsOf,
} from '@tinycld/core/server/internal/ids'
import { describe, expect, test } from 'vitest'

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

describe('the ids by date', () => {
    interface Range {
        _gte?: number
        _lte?: number
        _eq?: number
    }
    type Part = { fired_at?: Range; id?: { _gte: string; _lte: string }; _and?: readonly Part[] }

    const keeps = ({ fired_at: date, id, _and = [] }: Part, row: DatedId): boolean =>
        row.at >= (date?._gte ?? 0) &&
        row.at <= (date?._lte ?? row.at) &&
        row.at === (date?._eq ?? row.at) &&
        (id === undefined || (row.id >= id._gte && row.id <= id._lte)) &&
        _and.every(part => keeps(part, row))

    function datedDb(rows: readonly DatedId[]) {
        const least = <T>(values: T[]) => values.reduce((a, b) => (b < a ? b : a))
        const most = <T>(values: T[]) => values.reduce((a, b) => (b > a ? b : a))
        interface Query {
            where: Part
            groupBy?: readonly string[]
            measures: readonly { field?: string }[]
        }
        const aggregate = async (_name: string, { where, groupBy, measures }: Query) => {
            const found = rows.filter(row => keeps(where, row))
            if (groupBy === undefined) {
                const key = measures[1]?.field === 'id' ? 'id' : 'at'
                const all = found.map(row => row[key])
                const range = all.length > 0 && { first: least(all), last: most(all) }
                return [{ group: [], values: { count: found.length, ...range } }]
            }
            if (found.length > 1_000) throw new Error('too many groups')
            return found
                .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
                .map(({ id, at }) => ({ group: groupBy.length === 1 ? [id] : [at, id] }))
        }
        return { aggregate } as unknown as AggregateDb
    }

    const partsOf = async (rows: DatedId[], isNewestFirst: boolean) => {
        const found: DatedId[][] = []
        const db = datedDb(rows)
        const parts = datedPartsOf(db, 'core/rule_runs', {}, 'fired_at', isNewestFirst)
        for await (const part of parts) {
            expect(part.length).toBeLessThanOrEqual(1_000)
            found.push(part)
        }
        return found
    }

    // The ids have the opposite order of the dates, and 2,500 rows have one date
    const rows = Array.from({ length: 6_000 }, (_, index) => ({
        id: idOf(6_000 - index),
        at: index < 2_500 ? 7 : index * 1_000,
    }))

    test('gives each row one time, and the oldest part first', async () => {
        const parts = await partsOf(rows, false)
        const dates = parts.flat().map(({ at }) => at)
        expect(dates).toEqual(rows.map(({ at }) => at))
        expect(new Set(parts.flat().map(({ id }) => id)).size).toBe(6_000)
    })

    test('gives the newest part first when a caller asks for it', async () => {
        const parts = await partsOf(rows, true)
        expect(parts.flat()).toHaveLength(6_000)
        const newest = parts.map(part => part.at(-1)?.at ?? 0)
        expect(newest).toEqual(newest.toSorted((a, b) => b - a))
        expect(newest[0]).toBe(5_999_000)
    })

    test('gives nothing for no row', async () => {
        expect(await partsOf([], false)).toEqual([])
    })
})

test('gives pages of the ids after an id', async () => {
    const db = fakeDb(idsFrom(0, 2_500))
    const pages = await all(idPagesOf(db, 'core/labels', { after: idOf(99), size: 700 }))
    expect(pages.flat()).toEqual(idsFrom(100, 2_400))
    expect(pages.every(({ length }) => length <= 700)).toBe(true)
})
