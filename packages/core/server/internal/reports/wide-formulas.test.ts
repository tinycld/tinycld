// The largest formulas that the checks let through: 1,000 parts with the columns that it reads, and 32 levels. SQLite reads
// at most 1,000 levels of an expression, and the call has a limit of its memory. So no operator nests a level for each of
// its values, and none has the text of a value two times. `engine/run/run.test.ts` has `between` with days and instants.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { run, startRouteWorld } from './testing/route-world'

type Node = Record<string, unknown>

let world: Awaited<ReturnType<typeof startRouteWorld>>
beforeAll(async () => {
    world = await startRouteWorld()
})
afterAll(() => world.stop())

const amount = { path: [{ field: 'amount' }] }
const title = { path: [{ field: 'title' }] }
const value = (one: unknown) => ({ value: one })
const op = (name: string, ...args: Node[]): Node => ({ op: name, args })
const times = <T>(count: number, make: () => T) => Array.from({ length: count }, make)
const isBig = op('gt', amount, value(150))
const isSmall = op('lt', amount, value(0))
const nothing = op('case', isSmall, amount)

/** The formula in `count` columns, for the orders of 100, 200 and 1,000. */
async function cellsOf(formula: Node, count = 1) {
    const columns = Array.from({ length: count }, (_, i) => ({ id: `c${i}`, formula }))
    const spec = {
        version: 4,
        source: 'widgets.orders',
        columns: [{ id: 'title', ...title }, ...columns],
        sort: [{ col: 'title' }],
    }
    const { status, body, text } = await run(world.admin, { spec })
    expect(status, text).toBe(200)
    const rows = (body.rows ?? []).filter(row => row.kind === 'detail')
    return rows.map(({ cells }) => cells[`c${count - 1}`])
}

const WIDE: [name: string, formula: Node, want: unknown[]][] = [
    ['add', op('add', amount, ...times(998, () => value(1))), [1098, 1198, 1998]],
    ['mul', op('mul', amount, ...times(997, () => value(1)), value(2)), [200, 400, 2000]],
    ['min', op('min', amount, ...times(998, () => value(150))), [100, 150, 150]],
    ['max', op('max', amount, ...times(998, () => value(150))), [150, 200, 1000]],
    ['concat', op('concat', ...times(998, () => value('x')), title), null],
    ['coalesce', op('coalesce', ...times(199, () => nothing), amount), [100, 200, 1000]],
    ['and', op('if', op('and', ...times(331, () => isBig)), amount, value(0)), [0, 200, 1000]],
    ['or', op('if', op('or', ...times(331, () => isBig)), amount, value(0)), [0, 200, 1000]],
    [
        'case',
        op('case', ...times(248, () => [isSmall, value(0)]).flat(), isBig, amount, value(7)),
        [7, 200, 1000],
    ],
].map(([name, formula, want]) => [
    name,
    formula,
    want ?? ['Alpha', 'Beta', 'Epsilon'].map(one => `${'x'.repeat(998)}${one}`),
]) as [string, Node, unknown[]][]

test.each(WIDE)('%s with the most values', async (_, formula, want) => {
    expect(await cellsOf(formula)).toEqual(want)
})

const LEVELS = 31
/** `make` around `start`, one time for each level. */
const nested = (make: (inner: Node) => Node, start: Node, levels = LEVELS) =>
    times(levels, () => make).reduce((inner, wrap) => wrap(inner), start)
const isAny = (condition: Node) => op('if', condition, value(1), value(0))

const DEEP: [name: string, formula: Node, want: unknown[]][] = [
    ['add', nested(x => op('add', x, value(1)), amount), [131, 231, 1031]],
    [
        'add of 30 values',
        nested(x => op('add', x, ...times(29, () => value(1))), amount),
        [999, 1099, 1899],
    ],
    [
        'add of 30 values with parts of a cent',
        nested(x => op('add', x, value(0.25), ...times(28, () => value(1))), amount),
        [968, 1068, 1868],
    ],
    ['sub', nested(x => op('sub', x, value(1)), amount), [69, 169, 969]],
    ['round', nested(x => ({ ...op('round', x), scale: 0 }), amount), [100, 200, 1000]],
    ['div', nested(x => ({ ...op('div', x, value(1)), scale: 0 }), amount), [100, 200, 1000]],
    ['max', nested(x => op('max', x, value(150)), amount), [150, 200, 1000]],
    ['if', nested(x => op('if', isBig, x, value(7)), amount), [7, 200, 1000]],
    ['coalesce', nested(x => op('coalesce', x, value(0)), amount), [100, 200, 1000]],
    ['concat', nested(x => op('concat', x, value('')), title), ['Alpha', 'Beta', 'Epsilon']],
    ['upper', nested(x => op('upper', x), title), ['ALPHA', 'BETA', 'EPSILON']],
    ['isEmpty', nested(x => isAny(op('isEmpty', x)), amount, 15), [0, 0, 0]],
    ['between', nested(x => isAny(op('between', x, value(1), value(5000))), amount, 15), [1, 1, 1]],
]

test.each(DEEP)('%s in itself, %#', async (_, formula, want) => {
    expect(await cellsOf(formula)).toEqual(want)
})

describe('in more columns', () => {
    const many = op('add', amount, ...times(249, () => value(1)))

    test('five columns of 250 values', async () => {
        expect(await cellsOf(many, 5)).toEqual([349, 449, 1249])
    })
})
