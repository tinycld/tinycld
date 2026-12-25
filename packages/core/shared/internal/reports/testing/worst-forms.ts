import type {
    ReportSpec,
    SpecColumn,
    SpecNode,
} from '@tinycld/core/shared/internal/reports/definition/schema'

// Definitions that can use all of the stack of the server, and the longest that load. The stack of Node is longer, so a test
// in Node does not find a function with no limit: a test on a real server also reads these.

export interface WorstForm {
    name: string
    spec: unknown
    /** A part of the message of the refusal, or '' for a definition that loads. */
    refusal: string
}

const LIMIT = 'at most 32 levels'
const CIRCLE = 'reads itself'

const many = <T>(count: number, make: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => make(i))
const repeat = (count: number, node: SpecNode, wrap: (inner: SpecNode) => SpecNode): SpecNode =>
    count === 0 ? node : wrap(repeat(count - 1, node, wrap))

const add = (...args: SpecNode[]): SpecNode => ({ op: 'add', args })
const addOne = (node: SpecNode) => add(node, { value: 1 })
/** One more level with only one more node. */
const round = (node: SpecNode): SpecNode => ({ op: 'round', scale: 0, args: [node] })
const isMore = (node: SpecNode): SpecNode => ({ op: 'gt', args: [node, { value: 1 }] })
const lookup = (where: SpecNode, value: SpecNode = { path: [{ field: 'weight' }] }): SpecNode => ({
    op: 'lookup',
    source: 'zoo.animals',
    pick: 'max',
    value,
    where,
})
const exists = (where: SpecNode): SpecNode => ({ op: 'exists', link: [{ link: 'site' }], where })

const existsAndBack = (where: SpecNode) =>
    exists({ op: 'exists', link: [{ link: 'animals' }], where })

/** Each way in which a formula can read a column. The levels are those of one such formula. */
const READS: { name: string; levels: number; read: (col: string) => SpecNode }[] = [
    { name: 'itself', levels: 0, read: col => ({ col }) },
    { name: 'an operand', levels: 1, read: col => add({ col }, { col }) },
    {
        name: 'the condition of an if',
        levels: 2,
        read: col => ({ op: 'if', args: [isMore({ col }), { value: 1 }, { value: 2 }] }),
    },
    { name: 'the condition of a lookup', levels: 2, read: col => lookup(isMore({ col })) },
    { name: 'the value of a lookup', levels: 1, read: col => lookup({ value: true }, { col }) },
    {
        name: 'the condition of an exists in a lookup',
        levels: 3,
        read: col => lookup(exists(isMore({ col }))),
    },
    {
        name: 'an exists in an exists in a lookup',
        levels: 4,
        read: col => lookup(existsAndBack(isMore({ col }))),
    },
    {
        name: 'a lookup in the condition of a lookup',
        levels: 4,
        read: col => lookup(isMore(lookup(isMore({ col })))),
    },
    {
        name: 'a lookup in the value of a lookup',
        levels: 3,
        read: col => lookup({ value: true }, lookup(isMore({ col }))),
    },
]

const nameColumn: SpecColumn = { id: 'name', path: [{ field: 'name' }] }
const weight: SpecColumn = { id: 'w', path: [{ field: 'weight' }], aggregate: 'sum' }

const report = (parts: Partial<ReportSpec>) => ({
    version: 4,
    source: 'zoo.animals',
    groups: [{ id: 'g', col: 'name' }],
    columns: [nameColumn, weight],
    ...parts,
})

type ColumnPart = 'formula' | 'rollup'
type Read = (col: string) => SpecNode

const columnWith = (id: string, part: ColumnPart, node: SpecNode): SpecColumn =>
    part === 'formula' ? { id, formula: node } : { id, path: [{ field: 'weight' }], rollup: node }

/** Columns that each read the next one down to `w`, with the reader first or last in the definition. */
function chain(count: number, part: ColumnPart, read: Read, isReaderFirst: boolean) {
    const columns = many(count, i => columnWith(`c${i}`, part, read(i === 0 ? 'w' : `c${i - 1}`)))
    return [nameColumn, weight, ...(isReaderFirst ? columns.reverse() : columns)]
}

function chainForms(): WorstForm[] {
    const orders = [
        { order: 'reader first', isReaderFirst: true },
        { order: 'reader last', isReaderFirst: false },
    ]
    return READS.flatMap(({ name, levels, read }) =>
        (['formula', 'rollup'] as const).flatMap(part =>
            orders.flatMap(({ order, isReaderFirst }) => {
                const longest = Math.floor(32 / Math.max(levels, 1))
                const make = (count: number, inner: Read) =>
                    report({ columns: chain(count, part, inner, isReaderFirst) })
                return [
                    {
                        name: `95 of ${part}, through ${name}, ${order}`,
                        spec: make(95, read),
                        refusal: LIMIT,
                    },
                    {
                        name: `${longest} of ${part}, through ${name}, ${order}`,
                        // Operands that double have more than 1000 nodes on a row
                        spec: make(longest, col =>
                            name === 'an operand' && part === 'formula'
                                ? addOne({ col })
                                : read(col)
                        ),
                        refusal: '',
                    },
                ]
            })
        )
    )
}

/** Two columns that read each other. The sort key is read before the columns. */
const circleForms = (): WorstForm[] =>
    READS.flatMap(({ name, read }) =>
        (['formula', 'rollup'] as const).map(part => ({
            name: `a circle of ${part}, through ${name}`,
            spec: report({
                columns: [
                    nameColumn,
                    columnWith('a', part, read('b')),
                    columnWith('b', part, read('a')),
                ],
                sort: [{ formula: addOne({ col: 'a' }) }],
            }),
            refusal: CIRCLE,
        }))
    )

const section = { section: 's', title: 'S', key: 'cat' }
const textColumn: SpecColumn = { id: 't', path: [{ field: 'name' }], aggregate: 'max' }
/** A text, and a number that a computed row computes from its own cells. */
const readsText: SpecColumn = {
    id: 'x',
    formula: {
        op: 'if',
        args: [{ op: 'isEmpty', args: [{ col: 't' }] }, { value: 1 }, { value: 2 }],
    },
}

/** Rows that each read the one before. Only the last one reads the text column, so no row before it was asked for it. */
const rowChain = (count: number, levels: number) =>
    report({
        columns: [nameColumn, textColumn, readsText],
        layout: [
            section,
            ...many(count, i => ({
                row: `r${i}`,
                label: 'R',
                formula: repeat(levels, { subtotal: i === 0 ? 's' : `r${i - 1}` }, round),
                ...(i < count - 1 && { cells: { x: { value: 1 } } }),
            })),
        ],
    })

const layoutForms = (): WorstForm[] => [
    { name: '190 rows', spec: rowChain(190, 0), refusal: '' },
    { name: '190 rows of 9 levels', spec: rowChain(190, 9), refusal: '' },
    { name: '100 rows of 18 levels', spec: rowChain(100, 18), refusal: '' },
    { name: '60 rows of 30 levels', spec: rowChain(60, 30), refusal: '' },
    {
        name: 'a cell of a row that reads its own column',
        spec: report({
            layout: [section, { row: 'r', label: 'R', cells: { w: { col: 'w' } } }],
        }),
        refusal: 'would read itself',
    },
    {
        name: 'two cells of a row that read each other',
        spec: report({
            columns: [nameColumn, weight, { ...weight, id: 'v' }],
            layout: [
                section,
                { row: 'r', label: 'R', cells: { w: { col: 'v' }, v: { col: 'w' } } },
            ],
        }),
        refusal: 'would read itself',
    },
    {
        name: 'a cell of 32 columns of 32 levels, below a cell of 32 levels',
        spec: report({
            columns: [
                nameColumn,
                weight,
                { id: 'c0', formula: repeat(32, { col: 'w' }, round) },
                ...many(31, i => ({ id: `c${i + 1}`, formula: { col: `c${i}` } })),
            ],
            layout: [
                section,
                {
                    row: 'r',
                    label: 'R',
                    formula: { value: 1 },
                    cells: { w: repeat(32, { subtotal: 's' }, round) },
                },
            ],
        }),
        refusal: '',
    },
]

/** One formula that is as deep as its form can be. */
const formulaForms = (): WorstForm[] => {
    const all: [string, SpecNode][] = [
        ['operands', repeat(38, { value: true }, inner => ({ op: 'not', args: [inner] }))],
        ['conditions', repeat(78, { value: true }, exists)],
        ['values of lookups', repeat(78, { value: 1 }, inner => lookup({ value: true }, inner))],
        ['conditions of lookups', repeat(78, { value: true }, inner => lookup(inner))],
    ]
    return all.flatMap(([name, node]) => [
        { name: `${name}, in the filter`, spec: report({ filter: node }), refusal: LIMIT },
        {
            name: `${name}, in a column`,
            spec: report({ columns: [nameColumn, { id: 'x', formula: node }] }),
            refusal: LIMIT,
        },
    ])
}

/** Both limits in one report: 32 columns in a chain, and the last one has a formula of 32 levels. */
const longestForms = (): WorstForm[] => {
    const last: SpecNode = { col: 'w' }
    const deepest: [string, SpecNode][] = [
        ['operands', repeat(32, last, round)],
        ['conditions of exists in a lookup', lookup(repeat(15, isMore(last), existsAndBack))],
        ['conditions of lookups', repeat(16, last, inner => lookup(isMore(inner)))],
        ['values of lookups', repeat(32, last, inner => lookup({ value: true }, inner))],
    ]
    return deepest.flatMap(([name, node]) =>
        (['formula', 'rollup'] as const).map(part => ({
            name: `32 of ${part}, then 32 levels of ${name}`,
            spec: report({
                columns: chain(32, part, col => (col === 'w' ? node : { col }), true),
                sort: [{ formula: { col: 'c31' } }],
            }),
            refusal: '',
        }))
    )
}

export const worstForms = (): WorstForm[] => [
    ...chainForms(),
    ...circleForms(),
    ...longestForms(),
    ...layoutForms(),
    ...formulaForms(),
]
