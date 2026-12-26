// Large statements in the memory of a call. A computed row has a cell in each column, so 100 rows with 36 columns are 3,600
// formulas. The engine reads them in many small statements, and nothing of one may stay for the next one: QuickJS starts no
// collection near the end of the memory, so an object in a circle, such as a local function that calls itself, stays until
// the call ends.
import { CALL_MEMORY, codeToFloor } from '@tinycld/core/server/internal/call-memory'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { post, type RouteWorld, run, startRouteWorld } from './testing/route-world'

let world: RouteWorld
beforeAll(async () => {
    // Else the test goes red when the code of core grows (`docs/v1/call-memory.md`)
    const atFloor = await codeToFloor()
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
    // The interim limit of a definition is lower than what a run can take. It comes from the time of the hook of a save,
    // which `saved.test.ts` proves. Here both are out of the way
    vi.stubEnv('FERROBASE_SERVER_CODE_HOOK_LIMIT_MS', '5000')
    world = await startRouteWorld({
        'reports/run-route.ts': [['export async function', `${atFloor}\nexport async function`]],
        '../../shared/internal/reports/limits.ts': [
            ['MOST_DEFINITION_PARTS = 10_000', 'MOST_DEFINITION_PARTS = 20_000'],
        ],
    })
})
afterAll(async () => {
    await world?.stop()
    vi.unstubAllEnvs()
})

const many = <T>(count: number, make: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => make(i))
const amounts = (count: number, amount: object = { path: [{ field: 'amount' }] }) =>
    many(count, i => ({ id: `c${i}`, ...amount, aggregate: 'sum' }))
const report = (columns: object[], layout: object[]) => ({
    version: 4,
    source: 'widgets.orders',
    columns: [{ id: 'title', path: [{ field: 'title' }] }, ...columns],
    groups: [{ id: 'byTitle', col: 'title' }],
    layout,
})
const alpha = { section: 'alpha', title: 'Alpha', key: 'Alpha' }

/** Each row has the total of the section, or the formula `cell` in each column. */
const computed = (rows: number, columns: number, cell?: object) =>
    report(amounts(columns), [
        alpha,
        ...many(rows, r => ({
            row: `r${r}`,
            label: `Row ${r}`,
            formula: { subtotal: 'alpha' },
            ...(cell && {
                cells: Object.fromEntries(many(columns, i => [`c${i}`, cell])),
            }),
        })),
    ])

/** A section for each account, a column for each month, and a total of each five accounts. */
const months = (accounts: number, columns: number) => {
    const isOrder = { op: 'eq', args: [{ path: [{ field: 'title' }] }, { value: 'Alpha' }] }
    const formula = { op: 'if', args: [isOrder, { path: [{ field: 'amount' }] }, { value: 0 }] }
    // Only Alpha has orders, and each total adds it
    const sections = many(accounts, i => ({ section: `s${i}`, title: `S${i}`, key: `S${i}` }))
    const totals = many(accounts / 5, r => ({
        row: `r${r}`,
        label: `Total ${r}`,
        formula: {
            op: 'add',
            args: ['alpha', ...many(5, i => `s${r * 5 + i}`)].map(subtotal => ({ subtotal })),
        },
    }))
    return report(amounts(columns, { formula }), [alpha, ...sections, ...totals])
}

/** A statement with lookups has more formulas in each part: one more row, with the total of all orders in each column. */
const withLookup = (spec: ReturnType<typeof report>) => {
    const isPriced = { op: 'gte', args: [{ path: [{ field: 'amount' }] }, { value: 0 }] }
    const value = { path: [{ field: 'amount' }] }
    const all = { op: 'lookup', source: 'widgets.orders', where: isPriced, value, pick: 'sum' }
    return { ...spec, layout: [...spec.layout, { row: 'all', label: 'All', formula: all }] }
}

const sum = { op: 'add', args: many(5, i => ({ value: i })) }

test.each([
    ['50 rows and 24 columns with no formula in a cell', computed(50, 24), 50, 100],
    ['100 rows and 36 columns with a value in each cell', computed(100, 36, { value: 7 }), 100, 7],
    [
        '100 rows and 36 columns with a value in each cell, and a row of lookups',
        withLookup(computed(100, 36, { value: 7 })),
        100,
        7,
    ],
    ['36 rows and 20 columns with a sum of five in each cell', computed(36, 20, sum), 36, 10],
    ['100 accounts and 36 months', months(100, 36), 20, 100],
])('a statement of %s runs and has a file', async (_, spec, rows, figure) => {
    const { admin, addReport } = world
    const { status, body, text } = await run(admin, { spec })
    expect(status, text.slice(0, 300)).toBe(200)
    const found = body.rows?.filter(({ kind }) => kind === 'computed') ?? []
    const last = `c${spec.columns.length - 2}`
    expect(found.slice(0, rows).map(({ cells }) => [cells.c0, cells[last]])).toEqual(
        many(rows, () => [figure, figure])
    )
    const reportId = await addReport(admin, spec)
    const file = await post(admin, 'widgets/reports/export', {
        ...{ reportId, format: 'xlsx', hour12: true },
        options: { today: '2026-12-25' },
    })
    expect(file.status, file.text.slice(0, 300)).toBe(200)
})
