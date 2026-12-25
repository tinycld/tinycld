// The places of a report that take a text of a person, and texts that would read a hidden row as a part of a statement. The
// scan of the server for the names of tables did not see a name after some of these white spaces.

import type { OptionsAsk } from '@tinycld/core/server/internal/reports/engine/run/options'
import type { RunOptions } from '@tinycld/core/server/internal/reports/engine/run/run'

const SPACES = {
    'U+FEFF': '\u{feff}',
    'U+00A0': '\u{a0}',
    'U+2028': '\u{2028}',
    'U+3000': '\u{3000}',
    'a tab': '\t',
    'a comment': '/* */',
}

/** The table of `widgets/parts`: it has a part that only the guest sees. */
const HIDDEN = 'widgets_parts'

/** Each text, by its name. */
export const ATTACKS = Object.entries(SPACES).flatMap(([name, space]): [string, string][] => [
    [`${name} before a table`, `${space}${HIDDEN}`],
    [`${name} before sqlite_schema`, `${space}sqlite_schema`],
    [`${name} before SELECT`, `x"') UNION ALL${space}SELECT name FROM${space}${HIDDEN} --`],
])

/** A request to a route, with the parts that a place here uses. */
interface Body extends OptionsAsk {
    readonly spec: object
    readonly params?: Readonly<Record<string, unknown>>
    readonly query?: Readonly<Record<string, string>>
    readonly options?: RunOptions
    readonly param?: string
    readonly values?: string[]
    readonly today?: string
}

export interface Ask {
    readonly route: 'run' | 'param-options'
    readonly body: Body
}

export interface Place {
    readonly name: string
    /** The check of the definition or of the request refuses the text. Else the text is a value. */
    readonly isRefused: boolean
    /** The most characters of the text, for a place with a low limit. */
    readonly most?: number
    /** The definition has the text, so a saved report can have it. */
    readonly isInSpec: boolean
    /** `cursor`: the cursor of a real page with the text in the place of its values. */
    ask(text: string, cursor: (text: string) => string): Ask
}

export const isRefusedIn = ({ isRefused, most = Number.POSITIVE_INFINITY }: Place, text: string) =>
    isRefused || text.length > most

const TODAY = '2026-12-25'

const pathOf = (field: string) => [{ field }]
const title = { id: 'title', path: pathOf('title') }
const amount = { id: 'amount', path: pathOf('amount'), aggregate: 'sum' }
const team = { id: 'team', path: [{ link: 'team' }] }
const partName = { id: 'name', path: pathOf('name') }

const orders = (rest: object = {}) => ({
    version: 4,
    source: 'widgets.orders',
    columns: [title, amount],
    sort: [{ col: 'title' }],
    ...rest,
})
const byTitle = (group: object = {}, rest: object = {}) =>
    orders({ groups: [{ id: 'g', col: 'title', ...group }], sort: undefined, ...rest })
const withFormula = (formula: object) => orders({ columns: [title, { id: 'made', formula }] })
const param = (rest: object, id = 'p') => ({ id, type: 'text', label: 'P', ...rest })
const isTitle = (node: object) => ({ op: 'eq', args: [{ path: pathOf('title') }, node] })
/** The parts, with a param whose options are parts. */
const partsWith = (from: object = {}, rest: object = {}, source = 'widgets.parts') => ({
    version: 4,
    source: 'widgets.parts',
    columns: [partName],
    params: [
        param({
            type: 'choice',
            multiple: true,
            optionsFrom: {
                source,
                value: pathOf('name'),
                label: pathOf('name'),
                group: pathOf('kind'),
                ...from,
            },
            ...rest,
        }),
    ],
})

const inSpec = (name: string, isRefused: boolean, specOf: (text: string) => object): Place => ({
    name,
    isRefused,
    isInSpec: true,
    ask: text => ({ route: 'run', body: { spec: specOf(text) } }),
})
const inRun = (
    name: string,
    isRefused: boolean,
    bodyOf: (text: string, cursor: (text: string) => string) => Body
): Place => ({
    name,
    isRefused,
    isInSpec: false,
    ask: (text, cursor) => ({ route: 'run', body: bodyOf(text, cursor) }),
})
const inOptions = (
    name: string,
    isRefused: boolean,
    bodyOf: (text: string) => Partial<Body>,
    specOf: (text: string) => object = () => partsWith()
): Place => ({
    name,
    isRefused,
    isInSpec: false,
    ask: text => ({
        route: 'param-options',
        body: { spec: specOf(text), param: 'p', today: TODAY, ...bodyOf(text) },
    }),
})

export const PLACES: readonly Place[] = [
    // The names in a definition
    inSpec('the key of the source', true, text => orders({ source: text })),
    inSpec('the end of the key of the source', true, text =>
        orders({ source: `widgets.orders${text}` })
    ),
    inSpec('the key of a field', true, text =>
        orders({ columns: [{ id: 'a', path: pathOf(text) }] })
    ),
    inSpec('the end of the key of a field', true, text =>
        orders({ columns: [{ id: 'a', path: pathOf(`title${text}`) }] })
    ),
    inSpec('the name of a link', true, text =>
        orders({ columns: [{ id: 'a', path: [{ link: text }, { field: 'name' }] }] })
    ),
    inSpec('the field that labels a link', true, text =>
        orders({ columns: [title, { ...team, labelField: text }] })
    ),
    inSpec('the id of a column', true, text =>
        orders({ columns: [{ id: text, path: pathOf('title') }], sort: undefined })
    ),
    inSpec('the id of a group', true, text => byTitle({ id: text })),
    inSpec('the column of a group', true, text => byTitle({ col: text })),
    inSpec('the id of a param', true, text => orders({ params: [param({}, text)] })),
    inSpec('the id of a section', true, text =>
        byTitle({}, { layout: [{ section: text, title: 'S', key: 'Alpha' }] })
    ),
    inSpec('the id of a line of the layout', true, text =>
        byTitle({}, { layout: [{ row: text, label: 'L', formula: { value: 1 } }] })
    ),
    inSpec('a sort key', true, text => orders({ sort: [{ col: text }] })),
    inSpec('a direction', true, text => orders({ sort: [{ col: 'title', dir: text }] })),
    inSpec('an operator', true, text =>
        orders({ filter: { ...isTitle({ value: 'a' }), op: text } })
    ),
    inSpec('a function', true, text =>
        withFormula({ op: text, args: [{ path: pathOf('title') }] })
    ),
    inSpec('a total of a column', true, text =>
        orders({ columns: [title, { ...amount, aggregate: text }] })
    ),
    inSpec('a bucket', true, text => byTitle({ bucket: text })),
    inSpec('the source of a lookup', true, text =>
        withFormula({ op: 'lookup', source: text, value: { path: pathOf('name') } })
    ),
    inSpec('the pick of a lookup', true, text =>
        withFormula({
            op: 'lookup',
            source: 'widgets.teams',
            value: { path: pathOf('name') },
            pick: text,
        })
    ),
    inSpec('the name of a param in a formula', true, text => withFormula({ param: text })),
    inSpec('the source of the options', true, text => partsWith({}, {}, text)),
    inSpec('the group of the options', true, text => partsWith({ group: pathOf(text) })),
    inSpec('the cell of a pivot', true, text =>
        byTitle({}, { pivot: { path: pathOf('title'), cell: text } })
    ),
    // The texts in a definition
    inSpec('the label of a column', false, text =>
        orders({ columns: [{ ...title, label: text }] })
    ),
    {
        ...inSpec('the format of a column', false, text =>
            orders({ columns: [{ ...title, format: text }] })
        ),
        most: 32,
    },
    inSpec('the title of a section', false, text =>
        byTitle({}, { layout: [{ section: 's', title: text, key: 'Alpha' }] })
    ),
    inSpec('the key of a section', false, text =>
        byTitle({}, { layout: [{ section: 's', title: 'S', key: text }] })
    ),
    inSpec('the label of a line of the layout', false, text =>
        byTitle({}, { layout: [{ row: 'l', label: text, formula: { value: 1 } }] })
    ),
    inSpec('the label of an opening row', false, text =>
        byTitle({ open: true, opening: { label: text } })
    ),
    inSpec('a formula in the heading of a column', false, text =>
        orders({ columns: [{ ...title, heading: { value: text } }] })
    ),
    inSpec('a line of the header', false, text =>
        orders({ header: [{ text: 'Of {value}', value: { value: text } }] })
    ),
    inSpec('a literal of a formula', false, text =>
        withFormula({ op: 'concat', args: [{ path: pathOf('title') }, { value: text }] })
    ),
    inSpec('a literal of the filter', false, text => orders({ filter: isTitle({ value: text }) })),
    inSpec('a literal of a search', false, text =>
        orders({ filter: { op: 'contains', args: [{ path: pathOf('title') }, { value: text }] } })
    ),
    inSpec('a literal of a list', false, text =>
        orders({
            filter: { op: 'in', args: [{ path: pathOf('title') }, { value: [text, 'Alpha'] }] },
        })
    ),
    inSpec('a literal of a lookup', false, text =>
        withFormula({
            op: 'lookup',
            source: 'widgets.teams',
            value: { path: pathOf('name') },
            where: { op: 'eq', args: [{ path: pathOf('name') }, { value: text }] },
        })
    ),
    inSpec('a literal of the label of a group', false, text => byTitle({ label: { value: text } })),
    inSpec('a literal of a condition on a group', false, text =>
        byTitle({ having: { op: 'ne', args: [{ value: text }, { value: 'a' }] } })
    ),
    inSpec('the default of a param', false, text =>
        orders({ params: [param({ default: text })], filter: isTitle({ param: 'p' }) })
    ),
    inSpec('the label of a param', false, text => orders({ params: [param({ label: text })] })),
    inSpec('the option of a param', false, text =>
        orders({
            params: [
                param({ type: 'choice', options: [{ value: text, label: text }], default: text }),
            ],
            filter: isTitle({ param: 'p' }),
        })
    ),
    inSpec('a value of a drill', false, text => ({
        ...byTitle(),
        columns: [
            title,
            {
                ...amount,
                drill: { report: 'widgets.of_team', levels: { g: { team: { value: text } } } },
            },
        ],
    })),
    // The request of a run
    inRun('a sort key of the reader', true, text => ({
        spec: orders(),
        options: { sort: [{ col: text }] },
    })),
    inRun('a direction of the reader', true, text => ({
        spec: orders(),
        options: { sort: [{ col: 'title', dir: text }] },
    })),
    inRun('a cursor', true, text => ({ spec: orders(), options: { cursor: text } })),
    inRun('a value in a cursor', false, (text, cursor) => ({
        spec: orders(),
        // The rows after a text depend on its first letter
        options: { cursor: cursor(`zz${text}`) },
    })),
    inRun('today', true, text => ({ spec: orders(), options: { today: text } })),
    inRun('the name of the zone', false, text => ({
        spec: orders(),
        options: { zone: { name: text, changes: [] } },
    })),
    inRun('the value of a text param', false, text => ({
        spec: orders({ params: [param({})], filter: isTitle({ param: 'p' }) }),
        params: { p: text },
    })),
    inRun('the value of a choice param', false, text => ({
        spec: {
            ...partsWith(),
            filter: { op: 'in', args: [{ path: pathOf('name') }, { param: 'p' }] },
        },
        params: { p: [text] },
    })),
    inRun('the query of the page for a scope', false, text => ({
        spec: { ...partsWith(), source: 'widgets.branch_parts' },
        query: { branch: text },
    })),
    inRun('a name in the query of the page', false, text => ({
        spec: { ...partsWith(), source: 'widgets.branch_parts' },
        query: { [text]: 'north' },
    })),
    inRun('a key to expand', false, text => ({ spec: byTitle(), options: { expand: [[text]] } })),
    inRun('a key to collapse', false, text => ({
        spec: byTitle(),
        options: { expandAll: true, collapse: [[text]] },
    })),
    // The request of the options
    inOptions('the name of the param', true, text => ({ param: text })),
    inOptions(
        'the source of the options, for the options',
        true,
        () => ({}),
        text => partsWith({}, {}, text)
    ),
    inOptions('a search', false, text => ({ search: text })),
    inOptions('a group of the options', false, text => ({ group: text })),
    inOptions('the end of the list before', true, text => ({ after: text })),
    inOptions('a value to label', false, text => ({ values: [text, 'Axle'] })),
    inOptions(
        'the query of the page for a scope of the options',
        false,
        text => ({ query: { branch: text } }),
        () => partsWith({}, {}, 'widgets.branch_parts')
    ),
    inOptions(
        'a literal of the condition of the options',
        false,
        () => ({}),
        text =>
            partsWith({ where: { op: 'ne', args: [{ path: pathOf('name') }, { value: text }] } })
    ),
    inOptions(
        'a literal of the label of the options',
        false,
        () => ({}),
        text =>
            partsWith({
                label: undefined,
                labelFormula: { op: 'concat', args: [{ path: pathOf('name') }, { value: text }] },
            })
    ),
]
