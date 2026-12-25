import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'
import { describe, expect, test } from 'vitest'
import { loadSpec, type ShippedReports } from './load'
import type { ReportSpec, SpecNode } from './schema'

const field = (...keys: string[]) =>
    keys.map((key, i) => (i === keys.length - 1 ? { field: key } : { link: key }))

const name = { id: 'name', path: field('name') }
const valid = { version: 4, source: 'zoo.animals', columns: [name] }

type Definition = Omit<Partial<ReportSpec>, 'version'> & Record<string, unknown>
const load = (parts: Definition, shipped?: ShippedReports) =>
    loadSpec({ ...valid, ...parts }, zooSources, shipped)

function problemsOf(parts: Definition, shipped?: ShippedReports): Record<string, string> {
    const loaded = load(parts, shipped)
    if (!('refusal' in loaded)) return {}
    return Object.fromEntries(
        Object.entries(loaded.refusal.problems).map(([path, { message }]) => [path, message])
    )
}

const withFormula = (formula: SpecNode, more: Definition = {}) => ({
    columns: [name, { id: 'x', formula }],
    ...more,
})

describe('what loads', () => {
    test('a definition of version 4', () => {
        const loaded = load({})
        expect(loaded).toMatchObject({ spec: { definition: valid, aliased: [] } })
    })

    test('only version 4', () => {
        for (const version of [1, 2, 3, 5, '4', null, undefined]) {
            expect(loadSpec({ ...valid, version, later: 1 }, zooSources)).toEqual({
                refusal: {
                    status: 400,
                    problems: { version: { code: 'invalid', message: 'version must be 4' } },
                },
            })
        }
    })

    test('an unknown source names its path', () => {
        const spec = { version: 4, source: 'salesstub.gone', columns: [] }
        expect(loadSpec(spec, zooSources)).toEqual({
            refusal: {
                status: 422,
                problems: {
                    source: {
                        code: 'unknown_source',
                        message: 'the source "salesstub.gone" does not exist',
                    },
                },
            },
        })
    })

    test.each([null, undefined, 4, 'text', [], true])('%s is not a definition', input => {
        expect(loadSpec(input, zooSources)).toMatchObject({
            refusal: { status: 400, problems: { spec: { code: 'invalid' } } },
        })
    })

    // The client places the cells, and shows a layout that does not fit in another form
    test.each([
        ['with no room', [{ line: 1, span: 2 }, { line: 1 }]],
        [
            'on each other',
            [
                { line: 1, lines: 2 },
                { line: 2, start: 1 },
            ],
        ],
    ])('cells of a display %s', (_name, places) => {
        const cells = places.map((place, i) => ({ col: i === 0 ? 'name' : 'b', ...place }))
        const loaded = load({
            columns: [name, { id: 'b', path: field('species') }],
            display: { layouts: [{ width: 'mobile', tracks: 2, cells }] },
        } as never)
        expect(loaded).toHaveProperty('spec')
    })

    test('the input does not change', () => {
        const input = { ...valid, columns: [{ id: 'mass', path: field('mass') }], filter: null }
        const before = structuredClone(input)
        loadSpec(input, zooSources)
        expect(input).toEqual(before)
    })

    test('a null part is no part', () => {
        expect(load({ filter: null, sort: null } as never)).toHaveProperty('spec')
    })
})

describe('names that do not exist', () => {
    test.each<[string, Definition, string]>([
        [
            'columns.0.path.0.field',
            { columns: [{ id: 'x', path: field('gone') }] },
            'unknown_field',
        ],
        [
            'columns.0.path.0.link',
            { columns: [{ id: 'x', path: field('gone', 'name') }] },
            'unknown_link',
        ],
        ['sort.0.col', { sort: [{ col: 'gone' }] }, 'unknown_column'],
        ['columns.1.formula', withFormula({ param: 'gone' }), 'unknown_param'],
        ['columns.1.formula', withFormula({ col: 'gone' }), 'unknown_column'],
        [
            'columns.1.formula',
            withFormula({ record: 'gone', path: field('name') }),
            'unknown_group',
        ],
        [
            'columns.1.formula.source',
            withFormula({ op: 'lookup', source: 'zoo.gone', value: { path: field('name') } }),
            'unknown_source',
        ],
    ])('%s', (path, parts, code) => {
        expect(load(parts)).toMatchObject({
            refusal: { status: 422, problems: { [path]: { code } } },
        })
    })

    test('they hide the problems that are not about a name', () => {
        const loaded = load({ columns: [{ id: '1x', path: field('gone') }] })
        expect(loaded).toMatchObject({ refusal: { status: 422 } })
        expect(Object.keys('refusal' in loaded ? loaded.refusal.problems : {})).toEqual([
            'columns.0.path.0.field',
        ])
    })
})

describe('each problem is at its own part', () => {
    test('of the form', () => {
        expect(
            problemsOf({ columns: [{ ...name, sise: 1 }], sort: [{ dir: 'up' }] } as never)
        ).toEqual({
            'columns.0.sise': 'a report has no part "sise" here',
            'sort.0.dir': 'dir is asc or desc',
        })
    })

    test('of the form of a drill value', () => {
        const drill = (value: object) =>
            problemsOf({
                columns: [
                    name,
                    { ...name, id: 'b', drill: { report: 'r', levels: { g: { p: value } } } },
                ],
            } as never)
        const at = 'columns.1.drill.levels.g.p'
        const day = { value: '2026-01-01' }
        expect(drill({ range: { from: day, to: day }, x: 1 })).toEqual({
            [`${at}.x`]: 'a report has no part "x" here',
        })
        expect(drill({ range: { from: day } })).toEqual({
            [`${at}.range.to`]: 'a formula node is missing',
        })
        expect(drill({ range: { from: day, to: { pivotBound: 'end' } } })).toEqual({
            [`${at}.range.to.pivotBound`]: 'pivotBound is from or to',
        })
        expect(drill({ group: day, x: 1 })).toEqual({
            [`${at}.x`]: 'a report has no part "x" here',
        })
        expect(drill({ param: 4 })).toEqual({ [`${at}.param`]: 'this part is a text' })
    })

    test('more than one column', () => {
        const columns = [name, { id: 'name' }, { id: 'y', path: field('species'), scale: 2 }]
        expect(Object.keys(problemsOf({ columns }))).toEqual(['columns.1.id', 'columns.1'])
    })

    test('a list of 50 and the count of the others', () => {
        const columns = Array.from({ length: 80 }, (_, i) => ({ id: `c${i}` }))
        const loaded = load({ columns })
        if (!('refusal' in loaded)) throw new Error('it loaded')
        expect(Object.keys(loaded.refusal.problems)).toHaveLength(50)
        expect(loaded.refusal.more).toBe(30)
    })
})

describe('old names', () => {
    const mass = { path: field('mass') }
    const grouped = {
        groups: [{ id: 'g', col: 'animal' }],
        source: 'zoo.feedings',
        columns: [{ id: 'animal', path: [{ link: 'animal' }] }],
    }

    test('are replaced, and the answer says which ones', () => {
        const loaded = load({ columns: [name, { id: 'm', ...mass, aggregate: 'sum' }] })
        expect(loaded).toMatchObject({
            spec: {
                definition: { columns: [name, { path: field('weight') }] },
                aliased: [{ source: 'zoo.animals', from: 'mass', to: 'weight' }],
            },
        })
    })

    // The Go engine left the old name in the last four, and refused the report
    test.each<[string, Definition]>([
        ['a filter', { filter: { op: 'gt', args: [mass, { value: 1 }] } }],
        ['a sort', { sort: [{ formula: mass }] }],
        ['a lookup', withFormula({ op: 'lookup', source: 'zoo.animals', value: mass })],
        [
            'a record',
            {
                ...grouped,
                columns: [
                    ...grouped.columns,
                    { id: 'w', formula: { record: 'g', path: field('mass') }, detail: 'blank' },
                ],
            },
        ],
        [
            'the options of a param',
            {
                params: [
                    {
                        id: 'p',
                        type: 'choice',
                        optionsFrom: {
                            source: 'zoo.animals',
                            value: field('id'),
                            label: field('name'),
                            where: { op: 'gt', args: [mass, { value: 1 }] },
                        },
                    },
                ],
            },
        ],
        [
            'a cell of a layout',
            {
                columns: [
                    { id: 'species', path: field('species') },
                    { id: 'w', path: field('weight'), aggregate: 'sum' },
                ],
                groups: [{ id: 'g', col: 'species' }],
                layout: [
                    { section: 'a', title: 'A', key: 'cat' },
                    {
                        row: 'r',
                        label: 'R',
                        cells: {
                            w: { op: 'lookup', source: 'zoo.animals', value: mass, pick: 'sum' },
                        },
                    },
                ],
            },
        ],
        [
            'the value of a header line',
            {
                header: [
                    {
                        text: '{value}',
                        value: { op: 'lookup', source: 'zoo.animals', value: mass },
                    },
                ],
            },
        ],
    ])('%s', (_, parts) => {
        expect(load(parts)).toMatchObject({
            spec: { aliased: [{ source: 'zoo.animals', from: 'mass', to: 'weight' }] },
        })
    })
})

describe('the size of a formula', () => {
    const nested = (levels: number): SpecNode => {
        let node: SpecNode = { value: true }
        for (let i = 0; i < levels; i++) node = { op: 'not', args: [node] }
        return node
    }
    const message = 'a formula has at most 32 levels and 1000 nodes'

    test('32 levels load', () => {
        expect(load({ filter: nested(32) })).toHaveProperty('spec')
    })

    test.each([33, 60, 200, 5000])('%i levels do not', levels => {
        expect(problemsOf({ filter: nested(levels) }).filter).toContain(message)
    })

    test('1001 nodes do not', () => {
        const args = Array.from({ length: 1000 }, () => ({ value: true }))
        expect(problemsOf({ filter: { op: 'and', args } }).filter).toContain(message)
    })

    test('a formula counts the columns that it reads', () => {
        const twice = (id: string): SpecNode => ({ op: 'add', args: [{ col: id }, { col: id }] })
        const columns = Array.from({ length: 12 }, (_, i) => ({
            id: `c${i}`,
            formula: i === 0 ? { value: 1 } : twice(`c${i - 1}`),
        }))
        expect(Object.keys(problemsOf({ columns: [name, ...columns] }))).toEqual([
            'columns.10',
            'columns.11',
            'columns.12',
        ])
    })
})

describe('the worst input of 128 KiB is refused at once', () => {
    const size = 128 * 1024
    const lists = JSON.parse('['.repeat(size / 2) + ']'.repeat(size / 2))
    const filters = JSON.parse(
        `${'{"op":"not","args":['.repeat(size / 22)}{"value":true}${']}'.repeat(size / 22)}`
    )
    const keys = Object.fromEntries(Array.from({ length: size / 10 }, (_, i) => [`k${i}`, 1]))
    const wide = {
        op: 'and',
        args: Array.from({ length: size / 15 }, () => ({ value: true })),
    }
    const readers = [
        name,
        ...Array.from({ length: 99 }, (_, i) => ({
            id: `c${i}`,
            formula: { op: 'add', args: Array.from({ length: 99 }, (_, j) => ({ col: `c${j}` })) },
        })),
    ]
    test.each<[string, unknown]>([
        ['lists in lists as the definition', lists],
        ['lists in lists as a part', { ...valid, filter: lists }],
        ['lists in lists as a value', { ...valid, filter: { value: lists } }],
        ['conditions in conditions', { ...valid, filter: filters }],
        ['one object with many keys', { ...valid, ...keys }],
        ['one condition with many parts', { ...valid, filter: wide }],
        ['columns that read each other', { ...valid, columns: readers }],
        [
            'columns that read each other and are blank above a group',
            {
                ...valid,
                columns: readers.map((column, i) =>
                    i > 0 ? { ...column, blankAbove: 'g' } : column
                ),
                groups: [{ id: 'g', col: 'name' }],
            },
        ],
        [
            'a list of many columns',
            { ...valid, columns: Array.from({ length: size / 20 }, () => name) },
        ],
    ])('%s', (_, input) => {
        const times = [1, 2, 3].map(() => {
            const start = performance.now()
            expect(loadSpec(input, zooSources)).toMatchObject({ refusal: { status: 400 } })
            return performance.now() - start
        })
        // The other programs of the machine can stop one run, but not each of them
        expect(Math.min(...times)).toBeLessThan(50)
    })
})
