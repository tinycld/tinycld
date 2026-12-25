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
} from '@tinycld/core/server/internal/reports/engine/testing/farm'
import { plainStatement } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { expect, test } from 'vitest'

// The totals of a level are added up from those of the innermost groups. A count of different values cannot be added up, so
// a report with one more column of that kind totals the rows on each level: the two reports have the same cells.

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i < path.length - 1 ? { link: name } : { field: name })),
})
const call = (op: string, ...args: object[]) => ({ op, args })
const cost = field('cost')
/** The prices of the animals of a kind can be in two currencies, and then the amount is blank with a mark. */
const prices = {
    op: 'lookup',
    source: 'zoo.animals',
    pick: 'sum',
    value: field('price'),
    where: call('eq', field('species'), { outer: field('kind').path }),
}

const KEYS = {
    species: field('animal', 'species'),
    animal: { path: [{ link: 'animal' }] },
    kind: field('kind'),
    month: field('day'),
} as const

function randomReport({ pick, chance, below }: Random) {
    const total = (of: object, isAmount = false) => {
        const op = pick(['sum', 'sum', 'avg', 'min', 'max', isAmount ? 'sum' : 'count'])
        return { op, args: [of], ...(op === 'avg' && { scale: 0 }) }
    }
    const order = pick<readonly (keyof typeof KEYS)[]>([
        ['species', 'animal', 'kind'],
        ['kind', 'species'],
        ['month', 'animal'],
        ['animal', 'month', 'kind'],
        ['kind', 'month', 'species'],
    ])
    // SQLite of Node stops a lookup in three levels with "subqueries nested too deep", also when each level reads the rows.
    // SQLite of the server has no such limit
    const triple = call('mul', cost, { value: 3 })
    const amount = () => pick<object>([cost, triple, order.length < 3 ? prices : cost])
    const hasFill = order.at(-1) === 'animal' && chance(0.5)
    const groups = order.map((id, i) => ({
        id,
        col: id,
        subtotals: chance(0.5),
        ...(id === 'month' && { bucket: 'month' }),
        ...(i > 0 && i < order.length - 1 && id !== 'month' && chance(0.4) && { blank: 'skip' }),
        ...(chance(0.3) && {
            having: call('gt', call('count', cost), { value: below(3) }),
        }),
        ...(i === order.length - 1 && hasFill && { fill: {} }),
    }))
    const rolled = pick<object>([cost, triple])
    const aggregate = pick(['sum', 'avg', 'min', 'max', 'count'])
    const columns = [
        ...order.map(id => ({ id, ...KEYS[id] })),
        { id: 'cost', ...cost, aggregate, ...(aggregate === 'avg' && { scale: 0 }) },
        { id: 'both', formula: amount(), aggregate: 'sum' },
        { id: 'rolled', formula: rolled, rollup: total(rolled, true) },
        { id: 'found', formula: total(amount()) },
        ...(chance(0.3) ? [{ id: 'grams', ...field('grams'), aggregate: 'count' }] : []),
        ...(chance(0.3) ? [{ id: 'rows', ...cost, total: 'rows', aggregate: 'sum' }] : []),
        ...(chance(0.3)
            ? [{ id: 'part', formula: { ...call('percentOfTotal', call('sum', cost)), scale: 2 } }]
            : []),
    ]
    return {
        columns,
        groups,
        ...(chance(0.3) && { sort: [{ col: 'found', dir: 'desc' }] }),
        ...(chance(0.3) && { pivot: { ...field('currency'), cell: 'both' } }),
    }
}

const farm = growFarm(randomOf(1))
const reader = { db: fillFarm(new DatabaseSync(':memory:'), farm), seen: seenOf(farm, randomOf(2)) }

async function runOne(definition: ReturnType<typeof randomReport>, more: object[] = []) {
    const spec = loadFarm({ ...definition, columns: [...definition.columns, ...more] })
    const { read, seen } = observed(readFarm(reader))
    const { rows, notices } = await runFarm(reader, spec, { reading: read })
    const text = seen.map(statement => plainStatement(statement).text)
    const passes = Math.max(...text.map(one => one.match(/count\(\s*"rid"/g)?.length ?? 0))
    const cells = rows.map(({ cells: { different, ...own }, ...row }) => ({ ...row, cells: own }))
    return { cells, notices, passes }
}

test.each(Array.from({ length: 150 }, (_, seed) => seed))('report %i', async seed => {
    const definition = randomReport(randomOf(9000 + seed))
    const added = await runOne(definition)
    const different = { id: 'different', formula: call('countDistinct', field('grams')) }
    const ofRows = await runOne(definition, [different])
    expect(added.cells.length).toBeGreaterThan(1)
    expect(added.cells).toEqual(ofRows.cells)
    expect(added.notices).toEqual(ofRows.notices)
    expect(added.passes).toBe(1)
    expect(ofRows.passes).toBe(definition.groups.length + 1)
})

test('a sum of numbers that can have parts totals the rows on each level', async () => {
    const definition = randomReport(randomOf(9000))
    const { passes } = await runOne(definition, [
        { id: 'sum', ...field('grams'), aggregate: 'sum' },
    ])
    expect(passes).toBe(definition.groups.length + 1)
})
