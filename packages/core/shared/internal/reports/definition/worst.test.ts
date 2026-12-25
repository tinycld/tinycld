import { Session } from 'node:inspector'
import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'
import { describe, expect, test } from 'vitest'
import { Checker } from './checker'
import { type Currency, combine } from './currency'
import { loadSpec } from './load'
import type { SpecColumn, SpecNode } from './schema'

// Definitions that a user can send to use the time or the stack of the server. The server has a stack of 1 MiB, so a
// definition must be refused by its size: Node goes deeper before it fails.

const LIMITS =
    'with the columns that it reads, a formula has at most 32 levels and 1000 nodes, and it reads a chain of at most 32 columns'

const name: SpecColumn = { id: 'name', path: [{ field: 'name' }] }
const weight: SpecColumn = { id: 'w', path: [{ field: 'weight' }], aggregate: 'sum' }
const valid = { version: 4, source: 'zoo.animals', columns: [name] }
const grouped = { ...valid, groups: [{ id: 'g', col: 'name' }] }

const add = (...args: SpecNode[]): SpecNode => ({ op: 'add', args })
const many = <T>(count: number, make: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => make(i))

const refusalOf = (input: unknown) => {
    const loaded = loadSpec(input, zooSources)
    return 'refusal' in loaded ? loaded.refusal : { problems: {} }
}
const problemsOf = (input: unknown) => refusalOf(input).problems

/** Columns with a rollup, each made from the id of the column before it. */
const rollups = (count: number, rollup: (before: string) => SpecNode): SpecColumn[] => [
    name,
    weight,
    ...many(count, i => ({
        id: `c${i}`,
        path: [{ field: 'weight' }],
        rollup: rollup(i === 0 ? 'w' : `c${i - 1}`),
    })),
]
const twice = (id: string) => add({ col: id }, { col: id })
const twiceRow = (id: string) => add({ subtotal: id }, { subtotal: id })
const nested = (id: string, levels: number): SpecNode => {
    let node: SpecNode = { col: id }
    for (let i = 0; i < levels; i++) node = add(node, { value: 1 })
    return node
}

describe('rollups that read rollups', () => {
    test('32 levels load, also when each one reads the one before it two times', () => {
        expect(problemsOf({ ...grouped, columns: rollups(32, twice) })).toEqual({})
    })

    test('33 levels do not, at the rollup that has them', () => {
        expect(problemsOf({ ...grouped, columns: rollups(33, twice) })).toEqual({
            'columns.34.rollup': { code: 'invalid', message: LIMITS },
        })
    })

    test('95 columns end', () => {
        const paths = Object.keys(problemsOf({ ...grouped, columns: rollups(95, twice) }))
        expect(paths[0]).toBe('columns.34.rollup')
        // The list ends at 50
        expect(paths).toHaveLength(50)
    })

    test('the levels of each rollup count', () => {
        const columns = rollups(10, before => nested(before, 31))
        expect(Object.keys(problemsOf({ ...grouped, columns }))[0]).toBe('columns.3.rollup')
    })

    test('a rollup that is only another column counts', () => {
        const columns = rollups(95, before => ({ col: before }))
        expect(problemsOf({ ...grouped, columns })).toMatchObject({
            'columns.40.rollup': { code: 'invalid', message: LIMITS },
        })
        const last = [...columns].slice(2).reverse()
        expect(problemsOf({ ...grouped, columns: [name, weight, ...last] })).not.toEqual({})
    })

    test.each<[string, object]>([
        ['a formula', { columns: [{ id: 'x', formula: twice('c31') }] }],
        [
            'a label',
            { groups: [{ id: 'g', col: 'name', label: { op: 'concat', args: [{ col: 'c31' }] } }] },
        ],
        [
            'an opening cell',
            {
                groups: [
                    {
                        id: 'g',
                        col: 'name',
                        opening: { label: 'Open', cells: { w: twice('c31') } },
                    },
                ],
            },
        ],
        ['a sort key', { sort: [{ formula: twice('c31') }] }],
    ])('the levels count in %s that reads the last one', (_, parts) => {
        const more = 'columns' in parts && Array.isArray(parts.columns) ? parts.columns : []
        const columns = [...rollups(32, twice), ...more]
        const found = problemsOf({ ...grouped, ...parts, columns })
        expect(Object.values(found)).toEqual([{ code: 'invalid', message: LIMITS }])
    })

    test('rollups that read each other in a circle are refused', () => {
        const columns = rollups(95, before => ({ col: before }))
        const first = { ...name, id: 'c0', rollup: { col: 'c94' } }
        const circle = columns.map(column => (column.id === 'c0' ? first : column))
        expect(problemsOf({ ...grouped, columns: circle })).toMatchObject({
            'columns.2.rollup': { code: 'invalid', message: 'the formula of "c0" reads itself' },
        })
    })
})

test('a formula reads a chain of 32 columns, and not of 33', () => {
    const chain = (count: number) =>
        many(count, i => ({
            id: `c${i}`,
            formula: i === 0 ? { path: [{ field: 'weight' }] } : { col: `c${i - 1}` },
        }))
    expect(problemsOf({ ...valid, columns: chain(33) })).toEqual({})
    expect(problemsOf({ ...valid, columns: chain(34) })).toEqual({
        'columns.33': { code: 'invalid', message: LIMITS },
    })
})

test.each(['formula', 'rollup'])('a chain of columns with a long %s ends in a refusal', part => {
    // Each check that goes from column to column comes here before the size is known
    const deep = (id: string) => {
        let node: SpecNode = { col: id }
        for (let i = 0; i < 31; i++) node = { op: 'coalesce', args: [node, { value: 1 }] }
        return node
    }
    const columns = [
        { id: 'first', formula: { col: 'c0' } },
        ...many(98, i => {
            const read = deep(i === 97 ? 'first' : `c${i + 1}`)
            const own = part === 'formula' ? {} : { path: [{ field: 'weight' }] }
            return { id: `c${i}`, ...own, [part]: read, ...(i === 97 && { blankAbove: 'h' }) }
        }),
    ]
    const groups = [
        { id: 'g', col: 'first', muted: { col: 'c0' } },
        { id: 'h', col: 'first' },
    ]
    const { problems } = refusalOf({ ...valid, columns, groups })
    expect(Object.values(problems).map(({ message }) => message)).toContain(LIMITS)
})

test('the size of a rollup and of an opening cell is limited', () => {
    const wide: SpecNode = { op: 'add', args: many(1000, () => ({ value: 1 })) }
    const columns = [name, { ...weight, rollup: wide }]
    expect(problemsOf({ ...grouped, columns })).toEqual({
        'columns.1.rollup': { code: 'invalid', message: LIMITS },
    })
    const opening = { label: 'Open', cells: { w: wide } }
    const groups = [{ id: 'g', col: 'name', opening }]
    expect(problemsOf({ ...valid, columns: [name, weight], groups })).toEqual({
        'groups.0.opening.cells.w': { code: 'invalid', message: LIMITS },
    })
})

describe('the names of the currencies stay short', () => {
    test('in sums of the same two sums', () => {
        const read = (id: string): Currency => ({ kind: 'read', id, field: 'zoo.animals.fee' })
        let sums: (Currency | undefined)[] = [read('a'), read('b')]
        for (let i = 0; i < 32; i++) {
            sums = [combine(sums, 'at'), combine(sums.toReversed(), 'at')]
        }
        expect(sums.map(sum => sum?.id)).toEqual(['any:a,b', 'any:a,b'])
    })

    test('in lookups in each other around a long text', () => {
        const fee = (where: SpecNode, value: SpecNode): SpecNode => ({
            op: 'lookup',
            source: 'zoo.animals',
            value,
            where,
        })
        const nested = (text: string) => {
            let node = fee({ value: text }, { path: [{ field: 'fee' }] })
            for (let i = 0; i < 25; i++) node = fee({ value: true }, node)
            return node
        }
        const loaded = loadSpec(valid, zooSources)
        if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
        const checker = new Checker(loaded.spec.plan)
        const [a, again, b] = ['a', 'a', 'b'].map(text =>
            checker.lookupCurrencyId(nested(text.repeat(10_000)))
        )
        expect(a).toBe(again)
        expect(a).not.toBe(b)
        // Each long text is there one time, and the 25 lookups around it have only its id
        const lengths = [...checker.lookupTexts.keys()].map(({ length }) => length)
        expect(lengths.filter(length => length > 10_000)).toHaveLength(2)
        expect(lengths.reduce((sum, length) => sum + length, 0)).toBeLessThan(30_000)
    })
})

test('a long name of a part that does not exist is refused at its path', () => {
    const key = 'k'.repeat(100_000)
    expect(Object.keys(problemsOf({ ...valid, [key]: 1 }))).toEqual([key])
})

describe('the size of a layout', () => {
    const species: SpecColumn = { id: 'species', path: [{ field: 'species' }] }
    const statement = (layout: object[], more = {}) => ({
        ...valid,
        columns: [species, weight],
        groups: [{ id: 'g', col: 'species' }],
        layout,
        ...more,
    })
    const pivot = { path: [{ field: 'born' }], bucket: 'month', cell: 'w' }
    const sections = many(142, i => ({ section: `s${i}`, title: 'S', key: `k${i}` }))
    const totals = (rows: number) =>
        many(rows, r => ({
            row: `r${r}`,
            label: 'R',
            formula: add(...many(51, i => ({ subtotal: `s${(r * 7 + i) % 142}` }))),
        }))
    const tooLarge = "the layout's computed rows are too large; reference fewer earlier rows"

    test('many sections load', () => {
        expect(problemsOf(statement([...sections, ...totals(7)], { pivot }))).toEqual({})
    })

    test.each([29, 58])('%i rows that add many sections in each column of a pivot do not', rows => {
        const layout = [...sections, ...totals(rows)]
        expect(problemsOf(statement(layout, { pivot }))).toEqual({
            'layout.149': {
                code: 'invalid',
                message: `${tooLarge}, or lower maxColumns of the pivot`,
            },
        })
    })

    test('a row that reads the row before it two times has the size of both', () => {
        const rows = many(40, i => ({
            row: `r${i}`,
            label: 'R',
            formula: i === 0 ? { subtotal: 's' } : twiceRow(`r${i - 1}`),
        }))
        const layout = [{ section: 's', title: 'S', key: 'cat' }, ...rows]
        expect(problemsOf(statement(layout))).toEqual({
            'layout.10': { code: 'invalid', message: tooLarge },
        })
    })

    test('200 rows that each read the row before them load', () => {
        const rows = many(190, i => ({
            row: `r${i}`,
            label: 'R',
            formula: { subtotal: i === 0 ? 's' : `r${i - 1}` },
        }))
        const layout = [{ section: 's', title: 'S', key: 'cat' }, ...rows]
        expect(problemsOf(statement(layout))).toEqual({})
    })

    test('a column that reads other cells of its row has the size of these cells', () => {
        const tree = (depth: number): SpecNode =>
            depth === 0 ? { value: 1 } : add(tree(depth - 1), tree(depth - 1))
        const columns = [
            species,
            weight,
            { id: 'x', formula: add(...many(4, () => ({ col: 'w' }))) },
        ]
        const withCell = (depth: number) =>
            problemsOf(
                statement([{ row: 'r', label: 'R', cells: { w: tree(depth) } }], { columns })
            )
        expect(withCell(7)).toEqual({})
        expect(withCell(8)).toEqual({ 'layout.0': { code: 'invalid', message: tooLarge } })
    })
})

describe('a list that is too long stops the checks', () => {
    const items = (count: number) => many(count, i => ({ section: `s${i}`, key: i }))
    test.each<[string, string, object]>([
        ['columns', 'columns', { columns: many(101, i => ({ ...name, id: `c${i}` })) }],
        ['groups', 'groups', { groups: many(7, i => ({ id: `g${i}`, col: 'gone' })) }],
        ['sort keys', 'sort', { sort: many(11, () => ({ col: 'gone' })) }],
        ['params', 'params', { params: many(21, () => ({ id: '', type: 'date' })) }],
        ['layout items', 'layout', { layout: items(201) }],
        [
            'display layouts',
            'display.layouts',
            { display: { layouts: many(4, () => ({ width: 'mobile', tracks: 1, cells: [] })) } },
        ],
    ])('%s', (_, path, parts) => {
        // The other faults of the definition are not in the answer: no check looked for them
        const found = problemsOf({ ...valid, ...parts, filter: { op: 'gone' } })
        expect(Object.keys(found)).toEqual([path])
    })
})

describe('the time grows with the length of the definition', () => {
    const size = 128 * 1024
    const values = (count: number) => many(count, () => ({ value: true }))
    const lists = (depth: number) => JSON.parse('['.repeat(depth) + ']'.repeat(depth))
    const conditions = (depth: number) =>
        JSON.parse(`${'{"op":"not","args":['.repeat(depth)}{"value":true}${']}'.repeat(depth)}`)
    /** 99 columns, each with a formula that reads all of them `times` times. */
    const readers = (reads: number, more = {}) => [
        name,
        ...many(99, i => ({
            id: `c${i}`,
            formula: add(...many(Math.round(reads / 99), j => ({ col: `c${j % 99}` }))),
            ...more,
        })),
    ]
    const small = size / 4

    // Four times the length takes about four times as many steps. A cost of the square of the length takes 16 times as many.
    test.each<[string, (bytes: number) => unknown]>([
        ['lists in lists as the definition', bytes => lists(bytes / 2)],
        ['lists in lists as a part', bytes => ({ ...valid, filter: lists(bytes / 2) })],
        ['lists in lists as a value', bytes => ({ ...valid, filter: { value: lists(bytes / 2) } })],
        ['conditions in conditions', bytes => ({ ...valid, filter: conditions(bytes / 22) })],
        [
            'one object with many keys',
            bytes => ({
                ...valid,
                ...Object.fromEntries(many(Math.round(bytes / 10), i => [`k${i}`, 1])),
            }),
        ],
        [
            'one condition with many parts',
            bytes => ({ ...valid, filter: { op: 'and', args: values(bytes / 15) } }),
        ],
        ['columns that read each other', bytes => ({ ...valid, columns: readers(bytes / 12) })],
        [
            'columns that read each other and are blank above a group',
            bytes => ({ ...grouped, columns: readers(bytes / 12, { blankAbove: 'g' }) }),
        ],
        [
            'many columns',
            bytes => ({ ...valid, columns: many(Math.round(bytes / 40), () => name) }),
        ],
        [
            'many groups that read one long formula',
            bytes => ({
                ...valid,
                columns: [name, { id: 'x', formula: { op: 'coalesce', args: values(bytes / 30) } }],
                groups: many(Math.round(bytes / 50), i => ({
                    id: `g${i}`,
                    col: 'x',
                    muted: { col: 'x' },
                })),
            }),
        ],
    ])('%s', (_, make) => {
        const [short, long] = stepsOf([make(small), make(4 * small)])
        expect(short).toBeGreaterThan(0)
        expect(long / short).toBeLessThan(6)
    })

    test('a long column is checked one time for all lookups and groups that read it', () => {
        const big: SpecColumn = {
            id: 'big',
            formula: { op: 'coalesce', args: many(900, () => ({ value: 1 })) },
        }
        const reader = (i: number): SpecColumn => ({
            id: `c${i}`,
            aggregate: 'max',
            formula: {
                op: 'lookup',
                source: 'zoo.animals',
                value: { path: [{ field: 'fee' }] },
                where: { op: 'gt', args: [{ col: 'big' }, { value: i }] },
            },
        })
        const [short, long] = countSteps(
            [6, 60].map(count => () => {
                const columns = [name, big, ...many(count, reader)]
                expect(problemsOf({ ...grouped, columns })).toEqual({})
            })
        )
        expect(long / short).toBeLessThan(2)
    })

    test('a count of the steps finds a cost of the square of the length', () => {
        const pairs = (list: readonly number[]) =>
            list.filter(a => list.filter(b => a === b).length > 0)
        const [short, long] = countSteps(
            [many(100, i => i), many(400, i => i)].map(list => () => pairs(list))
        )
        expect(long / short).toBeGreaterThan(8)
    })
})

const stepsOf = (inputs: unknown[]) =>
    countSteps(
        inputs.map(input => () => {
            expect(loadSpec(input, zooSources)).toHaveProperty('refusal')
        })
    )

/**
 * How many times the functions of the definition run: V8 counts them. A clock is not good for this, because the other programs
 * of the machine change the time of one run by more than the factor that the test looks for. The counts of blocks
 * (`detailed`) are not good for it either: V8 loses some of them when it compiles a function again.
 */
function countSteps(runs: (() => unknown)[]): [number, number] {
    const session = new Session()
    session.connect()
    session.post('Profiler.enable')
    session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
    const steps = runs.map(run => {
        // Gives the counts since the last time, and starts again from 0
        session.post('Profiler.takePreciseCoverage')
        run()
        let count = 0
        session.post('Profiler.takePreciseCoverage', (error, { result }) => {
            if (error) throw error
            const own = result.filter(({ url }) => url.includes('/reports/definition/'))
            for (const { functions } of own) {
                for (const { ranges } of functions) for (const range of ranges) count += range.count
            }
        })
        return count
    })
    session.post('Profiler.stopPreciseCoverage')
    session.disconnect()
    const [short = 0, long = 0] = steps
    return [short, long]
}
