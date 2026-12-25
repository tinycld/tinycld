import { DatabaseSync } from 'node:sqlite'
import {
    fillFarm,
    growFarm,
    loadFarm,
    type Random,
    randomOf,
    readFarm,
    runFarm,
    seenOf,
    WORDS,
} from '@tinycld/core/server/internal/reports/engine/testing/farm'
import { plainStatement } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { expect, test } from 'vitest'

// Lookups with one value for the whole report share one read of their rows, when the rows of one have those of the others.
// A lookup that also reads the row around it reads its rows alone: with such a condition that is always true, it has the
// same value.

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i < path.length - 1 ? { link: name } : { field: name })),
})
const call = (op: string, ...args: object[]) => ({ op, args })
const isUnnamed = call('isEmpty', { outer: field('name').path })
const alwaysTrue = call('or', isUnnamed, call('not', isUnnamed))

const farm = growFarm(randomOf(3))
const reader = { db: fillFarm(new DatabaseSync(':memory:'), farm), seen: seenOf(farm, randomOf(4)) }

const DAYS = { early: '2025-02-28', middle: '2025-05-31', late: '2026-03-31' }
const params = Object.keys(DAYS).map(id => ({ id, type: 'date', label: id }))

type Lookup = { where: object[]; value?: object; pick?: string }

async function runLookups(lookups: readonly Lookup[], more: object[] = []) {
    const formulas = lookups.map(({ where: own, value = field('cost'), pick = 'sum' }) => {
        const all = [...own, ...more]
        const lookup = { op: 'lookup', source: 'zoo.meals', pick, value }
        const where = all.length > 1 ? call('and', ...all) : all[0]
        return { ...lookup, ...(where && { where }) }
    })
    const spec = loadFarm({
        source: 'zoo.sheds',
        params,
        columns: [
            { id: 'name', ...field('name') },
            ...formulas.map((formula, i) => ({ id: `l${i}`, formula })),
        ],
    })
    const { read, seen } = observed(readFarm(reader))
    const { rows, notices } = await runFarm(reader, spec, { reading: read, params: DAYS })
    // The rows and their total are two statements
    const reads = seen.map(
        one => [...plainStatement(one).text.matchAll(/"zoo_meals"\s+AS/g)].length
    )
    // The total of the report has no row around it, so only a lookup that reads no such row has a value there
    const lines = rows.filter(row => row.id.startsWith('d:'))
    return { rows: lines, notices, reads: Math.max(...reads) }
}

const day = field('day')
const param = (id: string) => ({ param: id })
const later = (id: string, months: number) => call('addMonths', param(id), { value: months })

function randomLookup({ pick, chance, below }: Random): Lookup {
    const limit = () => {
        const id = pick(['early', 'middle', 'late'])
        return chance(0.5) ? later(id, below(30) - 15) : param(id)
    }
    return {
        pick: pick(['sum', 'sum', 'count']),
        value: pick<object>([
            field('cost'),
            field('grams'),
            call('mul', field('cost'), { value: 2 }),
        ]),
        where: [
            ...(chance(0.6) ? [call('lte', day, limit())] : []),
            ...(chance(0.3) ? [call('gte', day, limit())] : []),
            ...(chance(0.3) ? [call('eq', field('kind'), { value: pick(WORDS) })] : []),
            ...(chance(0.3)
                ? [call(pick(['lt', 'eq']), call('fiscalYear', day), call('fiscalYear', limit()))]
                : []),
            // Unknown for two currencies
            ...(chance(0.2) ? [call('gt', field('cost'), field('animal', 'price'))] : []),
            ...(chance(0.4) ? [call('eq', field('currency'), { value: 'USD' })] : []),
        ],
    }
}

test.each(Array.from({ length: 100 }, (_, seed) => seed))('lookups %i', async seed => {
    const random = randomOf(700 + seed)
    const lookups = Array.from({ length: 4 }, () => randomLookup(random))
    const together = await runLookups(lookups)
    const alone = await runLookups(lookups, [alwaysTrue])
    expect(together.rows.length).toBeGreaterThan(1)
    expect(together.rows).toEqual(alone.rows)
    expect(together.notices).toEqual(alone.notices)
    expect(together.reads).toBeLessThanOrEqual(alone.reads)
})

const upTo = (limit: object): Lookup => ({ where: [call('lte', day, limit)] })
const from = (limit: object): Lookup => ({ where: [call('gte', day, limit)] })
const within = (start: object, end: object): Lookup => ({
    where: [call('gte', day, start), call('lte', day, end)],
})

test.each([
    [
        'one range has the others',
        1,
        [upTo(param('early')), upTo(param('late')), within(param('early'), param('middle'))],
    ],
    ['a known day some months before', 1, [upTo(param('late')), upTo(later('late', -12))]],
    ['no range has all rows', 1, [from(param('late')), { where: [] }, upTo(param('early'))]],
    ['ranges that only overlap', 2, [upTo(param('middle')), from(param('early'))]],
])('the reads of lookups: %s', async (_name, reads, lookups) => {
    expect((await runLookups(lookups)).reads).toBe(reads)
})

test('a known day some months later is the day that SQLite gives', async () => {
    const months = [-26, -12, -3, -1, 0, 1, 6, 11, 12, 37]
    const daysOf = (start: object) =>
        months.map((count, i) => ({
            id: `m${i}`,
            formula: call('addMonths', start, { value: count }),
        }))
    const cellsOf = async (start: object, given?: string) => {
        const spec = loadFarm({
            params: [{ id: 'start', type: 'date', label: 'Start' }],
            columns: [{ id: 'day', ...day }, ...daysOf(start)],
        })
        const { rows } = await runFarm(reader, spec, { params: { start: given } })
        return rows.map(({ cells }) => cells)
    }
    const leap = { ...farm, meals: farm.meals.map((one, i) => ({ ...one, day: ENDS[i] ?? null })) }
    const db = fillFarm(new DatabaseSync(':memory:'), leap)
    const spec = loadFarm({ columns: [{ id: 'day', ...day }, ...daysOf(day)] })
    const { rows } = await runFarm({ db, seen: leap }, spec)
    const ofRows = new Map(rows.map(({ cells }) => [cells.day, cells]))
    for (const end of ENDS) {
        const [known] = await cellsOf(param('start'), end)
        expect({ ...known, day: end }).toEqual(ofRows.get(end))
    }
})

const ENDS = ['2024-02-29', '2025-01-31', '2025-02-28', '2025-08-31', '2025-12-30', '2026-04-15']
