import {
    type ColumnFit,
    CURRENT_VERSION as CURRENT_SPEC_VERSION,
    type ParamDef,
    type ReportSpec,
    type SpecNode,
    specColumnSchema,
} from '@tinycld/core/shared/internal/reports/definition/schema'
import { describe, expect, it } from 'vitest'
import { placeCells, startingLayout } from '../table-lines'
import { CATALOG, SALES_KEY, TEAMS_KEY } from './catalog-fixture'
import { MAX_COLUMNS } from './columns'
import {
    type BuilderDraft,
    blankAboveChoices,
    blankAboveLabel,
    blankAboveTrips,
    builderSchema,
    type ColumnDraft,
    cellColumnIds,
    columnWithFit,
    displayIssues,
    draftFromSpec,
    draftIssues,
    emptyDraft,
    type FormulaDraft,
    groupTarget,
    keptParams,
    labelStart,
    layoutWithMinWidth,
    levelScope,
    offersBlankAbove,
    offersBlankSkip,
    offersDetailBlank,
    offersHaving,
    offersHidden,
    offersHideEmpty,
    offersInline,
    openingCellRows,
    openingDraft,
    setOpeningCell,
    showsBlankSkip,
    showsDetailLabel,
    showsHaving,
    showsHeading,
    showsHidden,
    showsHideEmpty,
    showsInline,
    showsMuted,
    specFromDraft,
    tidyFit,
    withBlankAbove,
    withinChoices,
} from './draft'
import { emptyCondition, emptyGroup } from './filter'
import { formulaContext } from './formula-context'
import { describeNode } from './formula-describe'
import { isEditableNode } from './formula-ops'

const RICH: ReportSpec = {
    version: CURRENT_SPEC_VERSION,
    source: SALES_KEY,
    params: [{ id: 'period', type: 'dateRange', label: 'Day', default: { preset: 'thisMonth' } }],
    columns: [
        { id: 'status', label: 'Status', path: [{ field: 'status' }] },
        { id: 'team', label: 'Team › Name', path: [{ link: 'team' }, { field: 'name' }] },
        { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
        { id: 'cost', label: 'Cost', path: [{ field: 'cost' }], aggregate: 'sum' },
        {
            id: 'profit',
            label: 'Profit',
            formula: { op: 'sub', args: [{ col: 'amount' }, { col: 'cost' }] },
            aggregate: 'sum',
        },
        { id: 'avg', label: 'Average', path: [{ field: 'amount' }], aggregate: 'avg', scale: 0 },
    ],
    filter: { op: 'between', args: [{ path: [{ field: 'day' }] }, { param: 'period' }] },
    sort: [{ col: 'amount', dir: 'desc' }],
    groups: [{ id: 'byStatus', col: 'status', subtotals: true }],
    pivot: { path: [{ field: 'day' }], bucket: 'month', cell: 'amount', maxColumns: 12 },
    layout: [
        { section: 'open', title: 'Open', key: 'open' },
        { section: 'paid', title: 'Paid', key: 'paid' },
        {
            row: 'gap',
            label: 'Open less paid',
            formula: { op: 'sub', args: [{ subtotal: 'open' }, { subtotal: 'paid' }] },
        },
    ],
}

describe('draftFromSpec and specFromDraft', () => {
    it('round-trip a spec the builder can edit in full', () => {
        const draft = draftFromSpec(RICH, { title: 'Sales', description: '' }, CATALOG)
        expect(specFromDraft(draft, CATALOG)).toEqual(RICH)
    })

    it('keeps a column’s tone, showWhen and writeIn through a saved copy', () => {
        const countSheet: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            params: [
                {
                    id: 'view',
                    type: 'choice',
                    label: 'View',
                    default: 'status',
                    options: [
                        { value: 'status', label: 'Stock status' },
                        { value: 'count', label: 'Count sheet' },
                    ],
                },
            ],
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ field: 'amount' }],
                    aggregate: 'sum',
                    tone: {
                        when: { op: 'lt', args: [{ path: [{ field: 'amount' }] }, { value: 0 }] },
                        tone: 'warning',
                    },
                    showWhen: { op: 'ne', args: [{ param: 'view' }, { value: 'count' }] },
                },
                {
                    id: 'counted',
                    label: 'Counted',
                    writeIn: true,
                    showWhen: { op: 'eq', args: [{ param: 'view' }, { value: 'count' }] },
                },
            ],
        }
        const draft = draftFromSpec(countSheet, { title: 'Count', description: '' }, CATALOG)
        const saved = specFromDraft({ ...draft, title: 'Count copy' }, CATALOG)
        expect(saved).toEqual(countSheet)
        expect(saved.columns[1]?.tone).toEqual({
            when: { op: 'lt', args: [{ path: [{ field: 'amount' }] }, { value: 0 }] },
            tone: 'warning',
        })
        expect(saved.columns[2]?.writeIn).toBe(true)
        // The view param stays: only the showWhen formulas read it.
        expect(saved.params?.map(p => p.id)).toEqual(['view'])
    })

    it('keeps parts the builder cannot edit unchanged', () => {
        const shipped: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                // Outside a lookup an exists belongs to the filter (formula.go ctxBase.exists).
                {
                    id: 'flag',
                    label: 'Has a team',
                    formula: { op: 'exists', link: [{ link: 'team' }] },
                },
                { id: 'amount', label: 'Amount', path: [{ field: 'amount' }] },
            ],
            filter: { op: 'case', args: [{ value: true }, { value: true }] },
        }
        const draft = draftFromSpec(shipped, { title: 'Shipped', description: '' }, CATALOG)
        expect(draft.columns[1]).toMatchObject({ kind: 'formula', formula: { kind: 'fixed' } })
        const renamed = { ...draft, title: 'Renamed' }
        expect(specFromDraft(renamed, CATALOG)).toEqual(shipped)
    })

    it('edits a formula over any column id', () => {
        const shipped: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'netAmount', label: 'Net', path: [{ field: 'amount' }], aggregate: 'sum' },
                {
                    id: 'half',
                    label: 'Half',
                    formula: { op: 'div', args: [{ col: 'netAmount' }, { value: 2 }], scale: 0 },
                },
            ],
        }
        const draft = draftFromSpec(shipped, { title: 'Shipped', description: '' }, CATALOG)
        expect(draft.columns[1]).toMatchObject({ kind: 'formula', formula: { kind: 'editable' } })
        expect(specFromDraft(draft, CATALOG)).toEqual(shipped)
    })

    it('edits an if, a lookup and a group record, and saves them as they were read', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'team', label: 'Team', path: [{ link: 'team' }] },
                { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
                { id: 'cost', label: 'Cost', path: [{ field: 'cost' }], aggregate: 'sum' },
                {
                    id: 'larger',
                    label: 'Larger',
                    formula: {
                        op: 'if',
                        args: [
                            { op: 'gt', args: [{ col: 'amount' }, { col: 'cost' }] },
                            { col: 'amount' },
                            { col: 'cost' },
                        ],
                    },
                },
                {
                    id: 'north',
                    label: 'North',
                    formula: {
                        op: 'lookup',
                        source: TEAMS_KEY,
                        where: {
                            op: 'eq',
                            args: [{ path: [{ field: 'name' }] }, { value: 'North' }],
                        },
                        value: { path: [{ field: 'name' }] },
                        pick: 'min',
                    },
                },
                {
                    id: 'name',
                    label: 'Name',
                    formula: { record: 'byTeam', path: [{ field: 'name' }] },
                },
            ],
            groups: [{ id: 'byTeam', col: 'team' }],
        }
        const draft = draftFromSpec(spec, { title: 'T', description: '' }, CATALOG)
        for (const column of draft.columns.slice(3)) {
            expect(column).toMatchObject({ kind: 'formula', formula: { kind: 'editable' } })
        }
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    it('keeps a param a formula reads, in a column or a layout row lookup', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            params: [
                { id: 'min', type: 'number', label: 'Least' },
                { id: 'team', type: 'text', label: 'Team' },
            ],
            columns: [
                { id: 'status', label: 'Status', path: [{ field: 'status' }] },
                {
                    id: 'over',
                    label: 'Over',
                    formula: { op: 'gt', args: [{ col: 'status' }, { param: 'min' }] },
                },
            ],
            groups: [{ id: 'byStatus', col: 'status' }],
            layout: [
                { section: 'open', title: 'Open', key: 'open' },
                {
                    row: 'named',
                    label: 'Named',
                    formula: {
                        op: 'lookup',
                        source: TEAMS_KEY,
                        where: {
                            op: 'eq',
                            args: [{ path: [{ field: 'name' }] }, { param: 'team' }],
                        },
                        value: { op: 'count', args: [{ path: [{ field: 'id' }] }] },
                    },
                },
            ],
        }
        const draft = draftFromSpec(spec, { title: 'T', description: '' }, CATALOG)
        expect(specFromDraft(draft, CATALOG).params).toEqual(spec.params)
    })

    it('keeps the spec header lines, and a param only a header line reads', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            params: [{ id: 'least', type: 'number', label: 'Least' }],
            columns: [{ id: 'status', label: 'Status', path: [{ field: 'status' }] }],
            header: [
                { text: 'At least {value}', value: { param: 'least' } },
                {
                    text: 'North: {value}',
                    value: {
                        op: 'lookup',
                        source: TEAMS_KEY,
                        where: {
                            op: 'eq',
                            args: [{ path: [{ field: 'name' }] }, { value: 'North' }],
                        },
                        value: { path: [{ field: 'name' }] },
                        pick: 'min',
                    },
                },
            ],
        }
        const draft = draftFromSpec(spec, { title: 'T', description: '' }, CATALOG)
        expect(keptParams(draft).map(p => p.id)).toEqual(['least'])
        const saved = specFromDraft(draft, CATALOG)
        expect(saved.header).toEqual(spec.header)
        expect(saved.params).toEqual(spec.params)
        expect(saved).toEqual(spec)
    })

    it('saves a lookup with no where, and paths whose links keep only rows with them, as read', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'team', label: 'Team', path: [{ link: 'team' }] },
                {
                    id: 'first_team',
                    label: 'First team',
                    formula: {
                        op: 'lookup',
                        source: TEAMS_KEY,
                        value: { path: [{ field: 'name' }] },
                    },
                },
                {
                    id: 'team_name',
                    label: 'Team name',
                    formula: { path: [{ link: 'team', with: 'required' }, { field: 'name' }] },
                },
                {
                    id: 'group_team',
                    label: 'Group team',
                    formula: {
                        record: 'byTeam',
                        path: [{ field: 'name' }],
                    },
                },
                {
                    id: 'kept',
                    label: 'Kept',
                    formula: { path: [{ link: 'team', with: 'optional' }] },
                },
            ],
            groups: [{ id: 'byTeam', col: 'team' }],
        }
        const draft = draftFromSpec(spec, { title: 'T', description: '' }, CATALOG)
        for (const column of draft.columns.slice(1)) {
            expect(column).toMatchObject({ kind: 'formula', formula: { kind: 'editable' } })
        }
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    it('saves no format a formula column no longer shows', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                {
                    id: 'ratio',
                    label: 'Ratio',
                    formula: { op: 'div', args: [{ value: 1 }, { value: 4 }], scale: 4 },
                    format: 'percent',
                },
            ],
        }
        const draft = draftFromSpec(spec, { title: 'T', description: '' }, CATALOG)
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
        const columns = draft.columns.map(column =>
            column.kind === 'formula'
                ? { ...column, formula: { kind: 'editable' as const, node: { value: 'text' } } }
                : column
        )
        expect(specFromDraft({ ...draft, columns }, CATALOG).columns[1]).toEqual({
            id: 'ratio',
            label: 'Ratio',
            formula: { value: 'text' },
        })
    })

    it('drops a param no filter or formula asks for', () => {
        const draft = draftFromSpec(RICH, { title: 'Sales', description: '' }, CATALOG)
        const unasked = {
            ...draft,
            filter: { kind: 'group' as const, match: 'all' as const, items: [] },
        }
        expect(specFromDraft(unasked, CATALOG).params).toBeUndefined()
    })
})

// The engine keeps whole cents when an amount is divided by a number: such a
// division must say scale 0 (formula.go), so the builder must know which
// columns and subtotals hold amounts. The editor settles scales as it edits; the
// spec settles them again, since a column read can become an amount elsewhere.
describe('the scale of a division and an average', () => {
    const META = { title: 'Sales', description: '' }
    const amountCols: ReportSpec['columns'] = [
        { id: 'status', label: 'Status', path: [{ field: 'status' }] },
        { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
        { id: 'cost', label: 'Cost', path: [{ field: 'cost' }], aggregate: 'sum' },
        {
            id: 'profit',
            label: 'Profit',
            formula: { op: 'sub', args: [{ col: 'amount' }, { col: 'cost' }] },
        },
    ]

    it('divides an amount formula by a number in whole cents', () => {
        const draft = draftFromSpec(
            { version: 4, source: SALES_KEY, columns: amountCols },
            META,
            CATALOG
        )
        const half: ColumnDraft = {
            kind: 'formula',
            id: 'half',
            label: 'Half',
            aggregate: '',
            scale: null,
            format: '',
            total: 'recompute',
            explicitTotal: false,
            labelField: '',
            formula: {
                kind: 'editable',
                node: { op: 'div', args: [{ col: 'profit' }, { value: 2 }] },
            },
        }
        const spec = specFromDraft({ ...draft, columns: [...draft.columns, half] }, CATALOG)
        expect(spec.columns[4]?.formula).toEqual({
            op: 'div',
            args: [{ col: 'profit' }, { value: 2 }],
            scale: 0,
        })
    })

    it('averages an amount formula in whole cents', () => {
        const draft = draftFromSpec(
            { version: 4, source: SALES_KEY, columns: amountCols },
            META,
            CATALOG
        )
        const columns = draft.columns.map(column =>
            column.id === 'profit' ? { ...column, aggregate: 'avg' as const } : column
        )
        expect(specFromDraft({ ...draft, columns }, CATALOG).columns[3]).toMatchObject({
            aggregate: 'avg',
            scale: 0,
        })
    })

    const layoutSpec = (columns: ReportSpec['columns']): ReportSpec => ({
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns,
        groups: [{ id: 'byStatus', col: 'status', subtotals: true }],
        layout: [
            { section: 'open', title: 'Open', key: 'open' },
            { row: 'third', label: 'A third', formula: { value: 0 } },
        ],
    })
    const third: FormulaDraft = {
        kind: 'editable',
        node: { op: 'div', args: [{ subtotal: 'open' }, { value: 3 }] },
    }
    const thirdOfOpen = (spec: ReportSpec) => {
        const draft = draftFromSpec(spec, META, CATALOG)
        const layout = draft.layout.map(item =>
            item.kind === 'row' ? { ...item, formula: third } : item
        )
        return specFromDraft({ ...draft, layout }, CATALOG).layout?.[1]?.formula
    }

    it('divides a layout subtotal of counts at the ratio scale', () => {
        const counts: ReportSpec['columns'] = [
            { id: 'status', label: 'Status', path: [{ field: 'status' }] },
            { id: 'sales', label: 'Sales', path: [{ field: 'id' }], aggregate: 'count' },
        ]
        expect(thirdOfOpen(layoutSpec(counts))).toEqual({
            op: 'div',
            args: [{ subtotal: 'open' }, { value: 3 }],
            scale: 4,
        })
    })

    it('divides a layout subtotal of amounts in whole cents', () => {
        expect(thirdOfOpen(layoutSpec(amountCols))).toEqual({
            op: 'div',
            args: [{ subtotal: 'open' }, { value: 3 }],
            scale: 0,
        })
    })
})

describe('emptyDraft', () => {
    it('starts a new report with the source’s first field', () => {
        const source = CATALOG.get(TEAMS_KEY)
        if (!source) throw new Error('fixture')
        const draft = emptyDraft(source)
        expect(draft.columns).toEqual([
            {
                kind: 'path',
                id: 'name',
                label: 'Name',
                path: [{ field: 'name' }],
                aggregate: '',
                scale: null,
                format: '',
                total: 'recompute',
                explicitTotal: false,
                labelField: '',
                detail: 'show',
            },
        ])
        expect(specFromDraft({ ...draft, title: 'Teams' }, CATALOG)).toEqual({
            version: CURRENT_SPEC_VERSION,
            source: TEAMS_KEY,
            columns: [{ id: 'name', label: 'Name', path: [{ field: 'name' }] }],
        })
    })
})

describe('builderSchema', () => {
    const schema = builderSchema(CATALOG)
    const base = draftFromSpec(RICH, { title: 'Sales', description: '' }, CATALOG)
    const messages = (value: unknown) => {
        const parsed = schema.safeParse(value)
        return parsed.success
            ? []
            : parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
    }

    it('accepts a valid draft', () => {
        expect(messages(base)).toEqual([])
    })

    it('asks how to total a column across a to-many link', () => {
        const source = CATALOG.get(TEAMS_KEY)
        if (!source) throw new Error('fixture')
        const draft = {
            ...emptyDraft(source),
            title: 'Teams',
            columns: [
                {
                    kind: 'path',
                    id: 'n',
                    label: 'Sales',
                    path: [{ link: 'sales', mode: 'aggregate' }, { field: 'id' }],
                    aggregate: '',
                    scale: null,
                    format: '',
                    total: 'recompute',
                    explicitTotal: false,
                    labelField: '',
                },
            ],
        }
        expect(messages(draft)).toEqual(['columns.0.aggregate: Choose how to total it'])
    })

    it('refuses a pivot or a layout without a group, and two columns with one id', () => {
        const noGroups = { ...base, groups: [], sort: [] }
        expect(messages(noGroups)).toEqual([
            'pivot.on: A pivot needs a group',
            'layout: A layout needs a group',
        ])
        const twice = { ...base, columns: [...base.columns, { ...base.columns[0] }] }
        expect(messages(twice)).toContain('columns.6.id: Two columns have this id')
    })

    it('needs a title', () => {
        expect(messages({ ...base, title: ' ' })).toEqual(['title: Enter a title'])
    })
})

const V2: ReportSpec = {
    version: CURRENT_SPEC_VERSION,
    source: SALES_KEY,
    params: [
        { id: 'asOf', type: 'asOf', label: 'As of', default: { preset: 'endOfLastMonth' } },
        {
            id: 'rows',
            type: 'choice',
            label: 'Rows',
            default: 'nonzero',
            options: [
                { value: 'nonzero', label: 'Non-zero' },
                { value: 'all', label: 'All' },
            ],
        },
        { id: 'min', type: 'number', label: 'Quantity' },
        {
            id: 'teams',
            type: 'choice',
            label: 'Teams',
            optionsFrom: {
                source: TEAMS_KEY,
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
            },
            multiple: true,
        },
    ],
    columns: [
        { id: 'team', label: 'Team', path: [{ link: 'team' }] },
        { id: 'name', label: 'Name', formula: { record: 'byTeam', path: [{ field: 'name' }] } },
        {
            id: 'amount',
            label: 'Amount',
            path: [{ field: 'amount' }],
            aggregate: 'sum',
            total: 'rows',
        },
        { id: 'quantity', label: 'Quantity', path: [{ field: 'quantity' }], aggregate: 'sum' },
        {
            id: 'north',
            label: 'North',
            formula: {
                op: 'lookup',
                source: TEAMS_KEY,
                where: { op: 'eq', args: [{ path: [{ field: 'name' }] }, { value: 'North' }] },
                value: { path: [{ field: 'id' }] },
                pick: 'min',
            },
        },
    ],
    filter: {
        op: 'and',
        args: [
            {
                op: 'lte',
                args: [
                    { op: 'addDays', args: [{ path: [{ field: 'day' }] }, { value: 0 }] },
                    { param: 'asOf' },
                ],
            },
            { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
        ],
    },
    sort: [
        { formula: { record: 'byTeam', path: [{ field: 'name' }] }, dir: 'desc' },
        { col: 'amount' },
    ],
    groups: [
        {
            id: 'byTeam',
            col: 'team',
            label: { record: 'byTeam', path: [{ field: 'name' }] },
            having: {
                op: 'and',
                args: [
                    { op: 'gte', args: [{ col: 'quantity' }, { param: 'min' }] },
                    {
                        op: 'or',
                        args: [
                            { op: 'eq', args: [{ param: 'rows' }, { value: 'all' }] },
                            {
                                op: 'ne',
                                args: [
                                    { op: 'sum', args: [{ path: [{ field: 'amount' }] }] },
                                    { value: 0 },
                                ],
                            },
                        ],
                    },
                ],
            },
            fill: {
                where: { op: 'startsWith', args: [{ path: [{ field: 'name' }] }, { value: 'A' }] },
            },
            open: true,
        },
    ],
    detail: {
        label: {
            op: 'concat',
            args: [
                { path: [{ field: 'customer' }] },
                { value: ' · ' },
                { path: [{ field: 'day' }] },
            ],
        },
    },
    display: {
        layouts: [
            {
                width: 'mobile',
                tracks: 3,
                cells: [
                    { col: 'team', line: 1, span: 3 },
                    { col: 'amount', line: 2, justify: 'end' },
                ],
            },
        ],
    },
}

const META = { title: 'T', description: '' }

describe('spec version 2 in the builder', () => {
    it('keeps every v2 part through the draft', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(specFromDraft(draft, CATALOG)).toEqual(V2)
        // A save that changes nothing writes the same bytes.
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(V2))
    })

    it('reads an aggregate condition and a relation condition as editable, and the rest as fixed', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const [column, fixed] = draft.groups[0]?.having.items ?? []
        expect(column).toMatchObject({
            kind: 'condition',
            subject: 'column',
            col: 'quantity',
            op: 'gte',
            param: 'min',
        })
        // or(...) reads back as an Any-of group: the param test is fixed, the total a condition (F8).
        expect(fixed).toMatchObject({
            kind: 'group',
            match: 'any',
            items: [
                { kind: 'fixed' },
                { kind: 'condition', subject: 'total', aggregate: 'sum', op: 'ne' },
            ],
        })
        expect(draft.filter.items[1]).toMatchObject({
            kind: 'condition',
            subject: 'field',
            path: [{ link: 'team' }],
            op: 'in',
            param: 'teams',
        })
        expect(draft.groups[0]?.fill).toMatchObject({
            on: true,
            where: { items: [{ kind: 'condition', op: 'startsWith' }] },
        })
        expect(draft.sort[0]).toMatchObject({ kind: 'formula', dir: 'desc' })
        expect(draft.columns[2]).toMatchObject({ total: 'rows' })
    })

    it('drops a param only when nothing reads it any more', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const noHaving = {
            ...draft,
            groups: draft.groups.map(g => ({ ...g, having: emptyGroup() })),
        }
        expect(keptParams(noHaving).map(p => p.id)).toEqual(['asOf', 'teams'])
        expect(specFromDraft(noHaving, CATALOG).params?.map(p => p.id)).toEqual(['asOf', 'teams'])
        // A newly asked param joins the kept ones.
        const asked: ParamDef = { id: 'least', type: 'amount', label: 'Least' }
        expect(keptParams(noHaving, asked).map(p => p.id)).toEqual(['asOf', 'teams', 'least'])
        // A param a sort formula, a group label or a row label reads stays.
        const read = (node: SpecNode) => ({ kind: 'editable' as const, node })
        const readers = {
            ...draft,
            filter: emptyGroup(),
            groups: draft.groups.map(g => ({
                ...g,
                having: emptyGroup(),
                label: read({ param: 'rows' }),
            })),
            sort: [
                {
                    kind: 'formula' as const,
                    formula: read({ param: 'min' }),
                    dir: 'asc' as const,
                    explicitDir: false,
                },
            ],
            detailLabel: read({ param: 'asOf' }),
        }
        expect(keptParams(readers).map(p => p.id)).toEqual(['asOf', 'rows', 'min'])
    })

    it('keeps the label field of a link column and of a pivot', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'team', label: 'Team', path: [{ link: 'team' }], labelField: 'region' },
                { id: 'plain', label: 'Plain', path: [{ link: 'team' }] },
                { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
            ],
            groups: [{ id: 'byTeam', col: 'team' }],
            pivot: {
                path: [{ link: 'team' }],
                cell: 'amount',
                maxColumns: 50,
                labelField: 'region',
            },
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.columns[0]).toMatchObject({ labelField: 'region' })
        expect(draft.columns[1]).toMatchObject({ labelField: '' })
        expect(draft.pivot).toMatchObject({ labelField: 'region' })
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(spec))
    })

    it('reads a fill condition that matches the group above, and writes it back', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'region', label: 'Region', path: [{ link: 'team' }, { field: 'region' }] },
                { id: 'team', label: 'Team', path: [{ link: 'team' }] },
                { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
            ],
            groups: [
                { id: 'g0', col: 'region' },
                {
                    id: 'g1',
                    col: 'team',
                    fill: {
                        where: {
                            op: 'eq',
                            args: [{ path: [{ field: 'region' }] }, { col: 'region' }],
                        },
                    },
                },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.groups[1]?.fill.where.items[0]).toMatchObject({
            kind: 'condition',
            op: 'eq',
            above: 'g0',
            value: '',
            param: '',
        })
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    it('saves a fill with no conditions as an empty fill', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [{ id: 'team', label: 'Team', path: [{ link: 'team' }] }],
            groups: [{ id: 'byTeam', col: 'team', fill: {} }],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.groups[0]?.fill).toEqual({ on: true, where: emptyGroup() })
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    // The Trial Balance shape: a group by if(prior year, retained earnings, account)
    // carries the account, so its fill conditions read the linked records.
    it('reads a group by a formula of a link as a record group, and writes it back', () => {
        const positive: SpecNode = {
            op: 'gt',
            args: [{ path: [{ field: 'quantity' }] }, { value: 0 }],
        }
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'team', label: 'Team', path: [{ link: 'team' }] },
                {
                    id: 'chosen',
                    label: 'Chosen',
                    formula: {
                        op: 'if',
                        args: [positive, { col: 'team' }, { path: [{ link: 'team' }] }],
                    },
                    labelField: 'region',
                },
                {
                    id: 'name',
                    label: 'Name',
                    formula: { record: 'byChosen', path: [{ field: 'name' }] },
                },
                { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
            ],
            groups: [
                {
                    id: 'byChosen',
                    col: 'chosen',
                    label: { record: 'byChosen', path: [{ field: 'name' }] },
                    fill: {
                        where: {
                            op: 'startsWith',
                            args: [{ path: [{ field: 'name' }] }, { value: 'A' }],
                        },
                    },
                },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(groupTarget(draft, CATALOG, { col: 'chosen' })?.key).toBe(TEAMS_KEY)
        expect(draft.groups[0]?.fill.where.items[0]).toMatchObject({
            kind: 'condition',
            subject: 'field',
            path: [{ field: 'name' }],
            op: 'startsWith',
            value: 'A',
        })
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(spec))
    })

    // levels.go: a bucketed level has no one value of its date column, so a label
    // formula starts from the bucket's text spelled by the first date's parts
    // (rows.go bucketSQL), never from {col}, which would show "(missing)" and run
    // as "(none)".
    it('starts a group label formula from what labels the level by default', () => {
        const columns: ColumnDraft[] = [
            {
                kind: 'path',
                id: 'day',
                label: 'Day',
                path: [{ field: 'day' }],
                aggregate: '',
                scale: null,
                format: '',
                total: 'recompute',
                explicitTotal: false,
                labelField: '',
            },
            {
                kind: 'path',
                id: 'amount',
                label: 'Amount',
                path: [{ field: 'amount' }],
                aggregate: 'sum',
                scale: null,
                format: '',
                total: 'recompute',
                explicitTotal: false,
                labelField: '',
            },
        ]
        const first: SpecNode = { op: 'min', args: [{ path: [{ field: 'day' }] }] }
        const year: SpecNode = { op: 'year', args: [first] }
        const month: SpecNode = { op: 'month', args: [first] }
        const padded: SpecNode = {
            op: 'if',
            args: [{ op: 'lt', args: [month, { value: 10 }] }, { value: '0' }, { value: '' }],
        }
        const concat = (...args: SpecNode[]) => ({ op: 'concat', args })
        const start = (bucket: '' | 'day' | 'month' | 'quarter' | 'year' | 'fiscalYear') =>
            labelStart({ id: 'g', col: 'day', bucket }, undefined, columns).node
        expect(start('year')).toEqual(concat(year))
        expect(start('fiscalYear')).toEqual(concat({ op: 'fiscalYear', args: [first] }))
        expect(start('quarter')).toEqual(
            concat(year, { value: '-Q' }, { op: 'quarter', args: [first] })
        )
        expect(start('month')).toEqual(concat(year, { value: '-' }, padded, month))
        expect(start('day')).toEqual(first)
        expect(start('')).toEqual(concat({ col: 'day' }))
        const teams = CATALOG.get(TEAMS_KEY)
        expect(labelStart({ id: 'g', col: 'team', bucket: '' }, teams, columns).node).toEqual(
            concat({ record: 'g', path: [{ field: 'name' }] })
        )
        // A level label reads every part of the bucketed start.
        const sales = CATALOG.get(SALES_KEY)
        if (!sales) throw new Error('fixture')
        const draft = { ...emptyDraft(sales), columns }
        const level = {
            ...draft,
            groups: [
                {
                    id: 'g',
                    col: 'day',
                    bucket: 'month' as const,
                    subtotals: false,
                    open: false,
                    label: null,
                    having: emptyGroup(),
                    inline: emptyGroup(),
                    muted: emptyGroup(),
                    fill: { on: false, where: emptyGroup() },
                },
            ],
        }
        const ctx = formulaContext(level, CATALOG, { kind: 'level', index: 0 })
        for (const bucket of ['day', 'month', 'quarter', 'year', 'fiscalYear'] as const) {
            const node = start(bucket)
            expect(isEditableNode(node, [])).toBe(true)
            expect(describeNode(ctx, node)).not.toContain('(missing)')
        }
    })

    it('reads a group level’s conditions against its columns and its record', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        expect(groupTarget(draft, CATALOG, { col: 'team' })?.key).toBe(TEAMS_KEY)
        expect(groupTarget(draft, CATALOG, { col: 'amount' })).toBeUndefined()
        const level = levelScope(draft, CATALOG, 0)
        const column = (key: string) => level.columns.find(c => c.key === key)
        expect(column('quantity')?.field.type).toBe('number')
        expect(column('gone')).toBeUndefined()
        // A link column is a relation to its target, so a condition asks for a record.
        expect(column('team')).toMatchObject({ label: 'Team', field: { type: 'relation' } })
        expect(column('team')?.target?.key).toBe(TEAMS_KEY)
        expect(level.records).toEqual([{ group: 'byTeam', label: 'Team', source: TEAMS_KEY }])
    })

    // levels.go own: a having reads only what a group row has.
    it('offers a level condition only the columns with a value on its rows', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const customer: ColumnDraft = {
            kind: 'path',
            id: 'customer',
            label: 'Customer',
            path: [{ field: 'customer' }],
            aggregate: '',
            scale: null,
            format: '',
            total: 'recompute',
            explicitTotal: false,
            labelField: '',
        }
        const level = levelScope({ ...draft, columns: [...draft.columns, customer] }, CATALOG, 0)
        expect(level.columns.map(c => c.key)).not.toContain('customer')
        expect(level.columns.map(c => c.key)).toContain('quantity')
    })

    it('hides a layout first group’s having, and a pivot’s row label, unless one is set', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const section = { kind: 'section' as const, id: 's', title: 'S', key: 'x' }
        const empty = { ...draft.groups[0], having: emptyGroup() }
        const laidOut = { layout: [section], groups: [empty] as BuilderDraft['groups'] }
        expect(offersHaving(laidOut, 0)).toBe(false)
        expect(showsHaving(laidOut, 0)).toBe(false)
        expect(offersHaving(laidOut, 1)).toBe(true)
        expect(showsHaving({ layout: [section], groups: draft.groups }, 0)).toBe(true)
        const pivot = { ...draft.pivot, on: true }
        expect(showsDetailLabel({ pivot, detailLabel: null })).toBe(false)
        const label = { kind: 'editable' as const, node: { value: 'x' } }
        expect(showsDetailLabel({ pivot, detailLabel: label })).toBe(true)
        expect(showsDetailLabel({ pivot: draft.pivot, detailLabel: null })).toBe(true)
    })

    it('refuses a having on a layout’s first group and a row label on a pivot', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const section = { kind: 'section' as const, id: 's', title: 'S', key: 'x' }
        const laidOut = draftIssues({ ...draft, layout: [section] }, CATALOG)
        expect(laidOut).toContainEqual({
            path: ['groups', 0, 'having'],
            message: "A layout's sections are fixed rows: hide rows on a deeper group",
        })
        const label = { kind: 'editable' as const, node: { value: 'x' } }
        const pivoted = draftIssues(
            { ...draft, pivot: { ...draft.pivot, on: true }, detailLabel: label },
            CATALOG
        )
        expect(pivoted.map(i => i.path.join('.'))).toContain('detailLabel')
    })

    it('names a group condition the draft can no longer run', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const columns = draft.columns.filter(c => c.id !== 'quantity')
        const issues = draftIssues({ ...draft, columns }, CATALOG).map(i => i.path.join('.'))
        expect(issues).toContain('groups.0.having')
        const fill = {
            on: true,
            where: {
                ...emptyGroup(),
                items: [{ ...emptyCondition([{ field: 'name' }]), op: 'eq' as const }],
            },
        }
        const blankFill = { ...draft, groups: draft.groups.map(g => ({ ...g, fill })) }
        expect(draftIssues(blankFill, CATALOG).map(i => i.path.join('.'))).toEqual([
            'groups.0.fill',
        ])
    })

    it('names a display layout the engine would refuse, at its cell', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const mobile = { width: 'mobile' as const, tracks: 2, cells: [{ col: 'team', line: 1 }] }
        const tablet = {
            width: 'tablet' as const,
            tracks: 2,
            cells: [
                { col: 'team', line: 1, span: 2 },
                { col: 'amount', line: 1 },
            ],
        }
        const issues = draftIssues({ ...draft, display: { layouts: [mobile, tablet] } }, CATALOG)
        expect(issues).toEqual([
            { path: ['display', 'layouts', 1, 'cells', 1], message: 'no room on line 1' },
        ])
        const wide = { ...mobile, tracks: 13 }
        const empty = { ...mobile, width: 'desktop' as const, cells: [] }
        const refused = draftIssues({ ...draft, display: { layouts: [wide, empty] } }, CATALOG)
        expect(refused).toEqual([
            { path: ['display', 'layouts', 0, 'tracks'], message: 'tracks is 1 to 12' },
            {
                path: ['display', 'layouts', 1, 'cells'],
                message: 'a layout places at least one column',
            },
        ])
    })

    it('names a column an arrangement does not have or places twice, and a second layout for a width', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const twice = {
            width: 'mobile' as const,
            tracks: 3,
            cells: [
                { col: 'team', line: 1 },
                { col: 'gone', line: 1 },
                { col: 'gone', line: 2 },
                { col: 'team', line: 2 },
            ],
        }
        const again = { width: 'mobile' as const, tracks: 1, cells: [{ col: 'team', line: 1 }] }
        const issues = draftIssues({ ...draft, display: { layouts: [twice, again] } }, CATALOG)
        expect(issues).toEqual([
            {
                path: ['display', 'layouts', 0, 'cells', 1, 'col'],
                message: 'the report has no column "gone"',
            },
            {
                path: ['display', 'layouts', 0, 'cells', 2, 'col'],
                message: 'the report has no column "gone"',
            },
            {
                path: ['display', 'layouts', 0, 'cells', 3, 'col'],
                message: 'a column is placed once per layout',
            },
            { path: ['display', 'layouts', 1, 'width'], message: 'one layout per width' },
        ])
    })

    it('refuses an arrangement with more cells than a report has columns', () => {
        const draft = draftFromSpec(V2, META, CATALOG)
        const cells = Array.from({ length: MAX_COLUMNS + 1 }, () => ({ col: 'team', line: 1 }))
        const many = { width: 'tablet' as const, tracks: 1, cells }
        expect(draftIssues({ ...draft, display: { layouts: [many] } }, CATALOG)).toEqual([
            {
                path: ['display', 'layouts', 0, 'cells'],
                message: `a layout places at most ${MAX_COLUMNS} columns`,
            },
        ])
    })
})

describe('a no-op save keeps what the spec says', () => {
    it('keeps a param that only another param’s options read, through a chain', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            params: [
                {
                    id: 'teams',
                    type: 'choice',
                    label: 'Teams',
                    optionsFrom: {
                        source: TEAMS_KEY,
                        value: [{ field: 'id' }],
                        label: [{ field: 'name' }],
                        where: {
                            op: 'eq',
                            args: [{ path: [{ field: 'region' }] }, { param: 'region' }],
                        },
                    },
                    multiple: true,
                },
                {
                    id: 'region',
                    type: 'choice',
                    label: 'Region',
                    optionsFrom: {
                        source: TEAMS_KEY,
                        value: [{ field: 'region' }],
                        label: [{ field: 'region' }],
                        where: {
                            op: 'startsWith',
                            args: [{ path: [{ field: 'name' }] }, { param: 'stem' }],
                        },
                    },
                },
                { id: 'stem', type: 'text', label: 'Stem' },
                { id: 'unread', type: 'text', label: 'Unread' },
            ],
            columns: [{ id: 'team', label: 'Team', path: [{ link: 'team' }] }],
            filter: { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(specFromDraft(draft, CATALOG)).toEqual({
            ...spec,
            params: spec.params?.filter(p => p.id !== 'unread'),
        })
        const kept = { ...spec, params: spec.params?.filter(p => p.id !== 'unread') }
        const again = draftFromSpec(kept, META, CATALOG)
        expect(JSON.stringify(specFromDraft(again, CATALOG))).toBe(JSON.stringify(kept))
    })

    // spec.go Column.Natural and OptionsFrom.Natural: a saved or copied report keeps
    // the natural order of a column's heading sort and of a param's option list.
    it('keeps a natural column and a natural option list, as the spec says them', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            params: [
                {
                    id: 'teams',
                    type: 'choice',
                    label: 'Teams',
                    optionsFrom: {
                        source: TEAMS_KEY,
                        value: [{ field: 'id' }],
                        label: [{ field: 'name' }],
                        natural: true,
                    },
                    multiple: true,
                },
            ],
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }], natural: true },
                { id: 'team', label: 'Team › Name', path: [{ link: 'team' }, { field: 'name' }] },
            ],
            filter: { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.columns[0]?.natural).toBe(true)
        expect(draft.columns[1]?.natural).toBeFalsy()
        const copy = specFromDraft({ ...draft, title: 'Sales copy' }, CATALOG)
        expect(copy).toEqual(spec)
        expect(JSON.stringify(copy)).toBe(JSON.stringify(spec))
    })

    // The column settings' natural control sets the draft's flag; off, a save writes none.
    it('saves the natural flag a column edit sets, and none when it is cleared', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                { id: 'team', label: 'Team › Name', path: [{ link: 'team' }, { field: 'name' }] },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        const [customer, team] = draft.columns
        if (!customer || !team) throw new Error('expected two columns')
        const on = specFromDraft(
            { ...draft, columns: [customer, { ...team, natural: true }] },
            CATALOG
        )
        expect(on.columns[1]).toEqual({ ...spec.columns[1], natural: true })
        const off = specFromDraft(
            { ...draft, columns: [customer, { ...team, natural: false }] },
            CATALOG
        )
        expect(off.columns[1]).toEqual(spec.columns[1])
    })

    // spec.go Column.BlankText: a saved or copied report keeps the text a NULL cell shows.
    it('keeps a column’s blank text, as the spec says it', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                {
                    id: 'team',
                    label: 'Team › Name',
                    path: [{ link: 'team' }, { field: 'name' }],
                    natural: true,
                    blankText: 'No team',
                },
            ],
        }
        expect(specColumnSchema.safeParse(spec.columns[1]).success).toBe(true)
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.columns[1]?.blankText).toBe('No team')
        expect(draft.columns[0]?.blankText).toBeFalsy()
        const copy = specFromDraft({ ...draft, title: 'Sales copy' }, CATALOG)
        expect(copy).toEqual(spec)
        expect(JSON.stringify(copy)).toBe(JSON.stringify(spec))
    })

    // The column settings' blank text control sets the draft's text; emptied, a save
    // writes none.
    it('saves the blank text a column edit sets, and none when it is emptied', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                { id: 'team', label: 'Team › Name', path: [{ link: 'team' }, { field: 'name' }] },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        const [customer, team] = draft.columns
        if (!customer || !team) throw new Error('expected two columns')
        const on = specFromDraft(
            { ...draft, columns: [customer, { ...team, blankText: 'No team' }] },
            CATALOG
        )
        expect(on.columns[1]).toEqual({ ...spec.columns[1], blankText: 'No team' })
        const off = specFromDraft(
            { ...draft, columns: [customer, { ...team, blankText: '' }] },
            CATALOG
        )
        expect(off.columns[1]).toEqual(spec.columns[1])
    })

    // check.go: the builder refuses the blank texts the engine refuses, at the column's
    // blankText.
    it('refuses a blank text with a space at an end or of more than 40 characters', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
                { id: 'team', label: 'Team › Name', path: [{ link: 'team' }, { field: 'name' }] },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        const [customer, team] = draft.columns
        if (!customer || !team) throw new Error('expected two columns')
        const schema = builderSchema(CATALOG)
        const pathsOf = (blankText: string) => {
            const parsed = schema.safeParse({
                ...draft,
                columns: [customer, { ...team, blankText }],
            })
            return parsed.success ? [] : parsed.error.issues.map(issue => issue.path.join('.'))
        }
        expect(pathsOf('No team')).toEqual([])
        expect(pathsOf('x'.repeat(40))).toEqual([])
        expect(pathsOf(' No team')).toEqual(['columns.1.blankText'])
        expect(pathsOf('No team ')).toEqual(['columns.1.blankText'])
        expect(pathsOf('x'.repeat(41))).toEqual(['columns.1.blankText'])
    })

    // spec.go binder.blankText and run.go checkBlankTexts: the builder refuses, at the
    // column's blankText and with the engine's words, a blank text on the pivot's cell
    // column and on a figure left blank on opened rows; a group-only column keeps it.
    const blankTextIssuesOf = (spec: ReportSpec) =>
        draftIssues(draftFromSpec(spec, META, CATALOG), CATALOG)
            .filter(issue => issue.path.at(-1) === 'blankText')
            .map(issue => ({ path: issue.path.join('.'), message: issue.message }))

    it('refuses a blank text on a pivot’s cell column', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'status', label: 'Status', path: [{ field: 'status' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ field: 'amount' }],
                    aggregate: 'sum',
                    blankText: 'None',
                },
            ],
            groups: [{ id: 'byStatus', col: 'status' }],
            pivot: { path: [{ field: 'day' }], bucket: 'month', cell: 'amount' },
        }
        expect(blankTextIssuesOf(spec)).toEqual([
            {
                path: 'columns.1.blankText',
                message:
                    "A pivot's cell column shows as the pivot's columns, so it has no blank text",
            },
        ])
        // Not the pivot's cell column: the same blank text is kept.
        expect(blankTextIssuesOf({ ...spec, pivot: undefined })).toEqual([])
    })

    it('refuses a blank text on a figure left blank on opened rows, not on a group-only column', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'status', label: 'Status', path: [{ field: 'status' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ field: 'amount' }],
                    aggregate: 'sum',
                    detail: 'blank',
                    blankText: 'None',
                },
                {
                    id: 'team',
                    label: 'Team › Name',
                    path: [{ link: 'team' }, { field: 'name' }],
                    detail: 'blank',
                    blankText: 'No team',
                },
            ],
            groups: [{ id: 'byStatus', col: 'status' }],
        }
        expect(blankTextIssuesOf(spec)).toEqual([
            {
                path: 'columns.1.blankText',
                message:
                    'A column blank on detail rows has a blank text only when it names the group',
            },
        ])
        // Shown on opened rows, the figure's NULL cell shows its blank text.
        const [status, amount, team] = spec.columns
        if (!status || !amount || !team) throw new Error('expected three columns')
        const shown = { ...amount, detail: undefined }
        expect(blankTextIssuesOf({ ...spec, columns: [status, shown, team] })).toEqual([])
    })

    it('keeps defaults the spec spells out', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: SALES_KEY,
            columns: [
                { id: 'status', label: 'Status', path: [{ field: 'status' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ field: 'amount' }],
                    aggregate: 'sum',
                    total: 'recompute',
                },
            ],
            sort: [{ col: 'amount', dir: 'asc' }],
            groups: [{ id: 'byStatus', col: 'status' }],
            pivot: { path: [{ field: 'day' }], bucket: 'month', cell: 'amount' },
            detail: {},
            display: {},
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(spec))
        // A pivot the builder turns on says no maxColumns until one other than the default is chosen.
        const fresh = draftFromSpec({ ...spec, pivot: undefined }, META, CATALOG)
        const on = {
            ...fresh,
            pivot: { ...fresh.pivot, on: true, path: [{ field: 'day' }], cell: 'amount' },
        }
        expect(specFromDraft(on, CATALOG).pivot).toEqual({
            path: [{ field: 'day' }],
            cell: 'amount',
        })
        const twelve = { ...on, pivot: { ...on.pivot, maxColumns: 12 } }
        expect(specFromDraft(twelve, CATALOG).pivot?.maxColumns).toBe(12)
    })
})

// D1: a grouped param from a source can name its group pick, "{group}" standing for
// the group's label.
describe('the group pick text of a param from a source', () => {
    const teamsParam = (groupLabel: string | undefined, grouped = true): ParamDef => ({
        id: 'teams',
        type: 'choice',
        label: 'Teams',
        optionsFrom: {
            source: TEAMS_KEY,
            value: [{ field: 'id' }],
            label: [{ field: 'name' }],
            ...(grouped ? { group: [{ field: 'region' }] } : {}),
            ...(groupLabel === undefined ? {} : { groupLabel }),
            where: { value: true },
        },
        multiple: true,
    })
    const specWith = (param: ParamDef): ReportSpec => ({
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        params: [param],
        columns: [{ id: 'team', label: 'Team', path: [{ link: 'team' }] }],
        filter: { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
    })
    const issues = (param: ParamDef) => {
        const draft = draftFromSpec(specWith(param), META, CATALOG)
        const parsed = builderSchema(CATALOG).safeParse(draft)
        return parsed.success
            ? []
            : parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
    }

    it('accepts a text that names the group, or none', () => {
        expect(issues(teamsParam('All {group} teams'))).toEqual([])
        expect(issues(teamsParam(''))).toEqual([])
        expect(issues(teamsParam(undefined))).toEqual([])
    })

    it('refuses what the engine refuses (params.go checkGroupLabel)', () => {
        expect(issues(teamsParam('Every team'))).toEqual([
            'params.0.optionsFrom.groupLabel: Write {group} where the group’s name goes',
        ])
        // Characters, as the server counts them: not bytes, and an emoji is one
        expect(issues(teamsParam(`{group}${'é'.repeat(193)}`))).toEqual([])
        expect(issues(teamsParam(`{group}${'😀'.repeat(194)}`))).toEqual([
            'params.0.optionsFrom.groupLabel: Use at most 200 characters',
        ])
        expect(issues(teamsParam('All {group}', false))).toEqual([
            'params.0.optionsFrom.groupLabel: Group the list to name its groups',
        ])
    })

    it('saves a set text in the spec’s key order and leaves out an empty one', () => {
        const set = specWith(teamsParam('All {group} teams'))
        expect(JSON.stringify(specFromDraft(draftFromSpec(set, META, CATALOG), CATALOG))).toBe(
            JSON.stringify(set)
        )
        const empty = draftFromSpec(specWith(teamsParam('')), META, CATALOG)
        expect(specFromDraft(empty, CATALOG)).toEqual(specWith(teamsParam(undefined)))
    })
})

// N1: a choice param's header line is kept through the builder, which offers no editor
// for it.
describe('the header line of a choice param', () => {
    const basis: ParamDef = {
        id: 'basis',
        type: 'choice',
        label: 'Basis',
        default: 'accrual',
        header: '{label} basis',
        options: [
            { value: 'accrual', label: 'Accrual' },
            { value: 'cash', label: 'Cash' },
        ],
    }
    const spec: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        params: [basis],
        columns: [{ id: 'status', label: 'Status', path: [{ field: 'status' }] }],
    }

    it('round-trips a spec with a header through the draft unchanged', () => {
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(draft.params[0]?.header).toBe('{label} basis')
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(spec))
    })
})

// E1: a grouped param from a source orders its groups (spec.go OptionsFrom.GroupOrder):
// by name, by the group field's declared options, or by a field of the source.
describe('the group order of a param from a source', () => {
    type Order = NonNullable<NonNullable<ParamDef['optionsFrom']>['groupOrder']>
    const teamsParam = (groupOrder: Order, group = [{ field: 'region' }]): ParamDef => ({
        id: 'teams',
        type: 'choice',
        label: 'Teams',
        optionsFrom: {
            source: TEAMS_KEY,
            value: [{ field: 'id' }],
            label: [{ field: 'name' }],
            ...(group.length > 0 ? { group } : {}),
            groupOrder,
            groupLabel: 'All {group} teams',
            where: { value: true },
        },
        multiple: true,
    })
    const specWith = (param: ParamDef): ReportSpec => ({
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        params: [param],
        columns: [{ id: 'team', label: 'Team', path: [{ link: 'team' }] }],
        filter: { op: 'in', args: [{ path: [{ link: 'team' }] }, { param: 'teams' }] },
    })
    const issuePaths = (param: ParamDef) => {
        const draft = draftFromSpec(specWith(param), META, CATALOG)
        const parsed = builderSchema(CATALOG).safeParse(draft)
        return parsed.success ? [] : parsed.error.issues.map(issue => issue.path.join('.'))
    }
    const orders: Order[] = [
        { by: 'label' },
        { by: 'declared' },
        { by: 'path', path: [{ field: 'name' }] },
    ]

    it('saves each order as the spec holds it, through the draft and back', () => {
        for (const order of orders) {
            const spec = specWith(teamsParam(order))
            expect(issuePaths(teamsParam(order))).toEqual([])
            expect(JSON.stringify(specFromDraft(draftFromSpec(spec, META, CATALOG), CATALOG))).toBe(
                JSON.stringify(spec)
            )
        }
    })

    // What the engine refuses (bind.go / params.go): the field's own order of a group
    // that is not a select, and an order with no groups to order.
    it('refuses what the engine refuses', () => {
        expect(issuePaths(teamsParam({ by: 'declared' }, [{ field: 'name' }]))).toEqual([
            'params.0.optionsFrom.groupOrder',
        ])
        expect(issuePaths(teamsParam({ by: 'label' }, []))).toContain(
            'params.0.optionsFrom.groupOrder'
        )
    })
})

// E2: a column that only names its group (the team's region on each of the team's
// rows) is left blank on opened rows (spec.go Column.Detail, "blank").
describe('a column blank on opened rows', () => {
    const BLANK_REGION: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'team', label: 'Team', path: [{ link: 'team' }] },
            {
                id: 'region',
                label: 'Region',
                formula: { record: 'byTeam', path: [{ field: 'region' }] },
                detail: 'blank',
            },
            { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
        ],
        groups: [{ id: 'byTeam', col: 'team' }],
    }
    const issuePaths = (draft: BuilderDraft) => {
        const parsed = builderSchema(CATALOG).safeParse(draft)
        return parsed.success ? [] : parsed.error.issues.map(issue => issue.path.join('.'))
    }
    const labelled = (node: SpecNode): FormulaDraft => ({ kind: 'editable', node })
    const offered = (draft: BuilderDraft) =>
        draft.columns.map((_, index) => offersDetailBlank(draft, index))

    it('keeps a blank column through the draft and back, and a shown one says nothing', () => {
        const draft = draftFromSpec(BLANK_REGION, META, CATALOG)
        expect(draft.columns.map(column => column.detail)).toEqual(['show', 'blank', 'show'])
        expect(issuePaths(draft)).toEqual([])
        const saved = specFromDraft(draft, CATALOG)
        expect(saved).toEqual(BLANK_REGION)
        expect(saved.columns[0]).not.toHaveProperty('detail')
        expect(saved.columns[2]).not.toHaveProperty('detail')
        const shown = {
            ...draft,
            columns: draft.columns.map(column => ({ ...column, detail: 'show' as const })),
        }
        for (const column of specFromDraft(shown, CATALOG).columns) {
            expect(column).not.toHaveProperty('detail')
        }
    })

    it('starts a new report’s column shown on opened rows', () => {
        const source = CATALOG.get(SALES_KEY)
        if (!source) throw new Error('fixture')
        expect(emptyDraft(source).columns.map(column => column.detail)).toEqual(['show'])
    })

    // Offered where the engine accepts it: a grouped report, on any column but the one
    // that names opened rows (the first column with no row label, or the column a row
    // label of exactly {col} is).
    it('offers Leave blank on a grouped report, never on the column that names opened rows', () => {
        const draft = draftFromSpec(BLANK_REGION, META, CATALOG)
        expect(offered(draft)).toEqual([false, true, true])
        expect(offered({ ...draft, groups: [] })).toEqual([false, false, false])
        expect(offered({ ...draft, detailLabel: labelled({ col: 'region' }) })).toEqual([
            true,
            false,
            true,
        ])
        const overTeam = labelled({ op: 'concat', args: [{ col: 'team' }, { value: '!' }] })
        expect(offered({ ...draft, detailLabel: overTeam })).toEqual([true, true, true])
        const byCustomer = labelled({ path: [{ field: 'customer' }] })
        expect(offered({ ...draft, detailLabel: byCustomer })).toEqual([true, true, true])
    })

    it('refuses a blank column where the engine refuses it (bind.go columns.N.detail)', () => {
        const draft = draftFromSpec(BLANK_REGION, META, CATALOG)
        expect(issuePaths({ ...draft, groups: [] })).toContain('columns.1.detail')
        const first = draft.columns.map((column, i) =>
            i === 0 ? { ...column, detail: 'blank' as const } : column
        )
        expect(issuePaths({ ...draft, columns: first })).toContain('columns.0.detail')
        expect(issuePaths({ ...draft, detailLabel: labelled({ col: 'region' }) })).toContain(
            'columns.1.detail'
        )
    })

    const issueAt = (draft: BuilderDraft, path: string) => {
        const parsed = builderSchema(CATALOG).safeParse(draft)
        if (parsed.success) return undefined
        return parsed.error.issues.find(issue => issue.path.join('.') === path)?.message
    }
    const pivoted = (draft: BuilderDraft): BuilderDraft => ({
        ...draft,
        pivot: {
            ...draft.pivot,
            on: true,
            path: [{ field: 'day' }],
            bucket: 'month',
            cell: 'amount',
        },
    })

    // A pivot report has no opened rows (bind.go detailBlank, as detail.label), so Leave
    // blank would do nothing there.
    it('never offers Leave blank on a pivot report, and says why a blank is refused there', () => {
        const draft = draftFromSpec(BLANK_REGION, META, CATALOG)
        expect(offered(pivoted(draft))).toEqual([false, false, false])
        expect(issueAt(pivoted(draft), 'columns.1.detail')).toBe(
            'A pivot report has no opened rows: show the column on them'
        )
        expect(issueAt(draft, 'columns.1.detail')).toBeUndefined()
    })

    // Teams by region, each team's sales nested under it as child rows. A nest level's
    // child rows are named by that level's first column (nest.go firstLabel, cols[0]),
    // whatever the row label says, so that column cannot be blank on them; the level's
    // later columns can.
    const NESTED_SALES: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: TEAMS_KEY,
        columns: [
            { id: 'region', label: 'Region', path: [{ field: 'region' }] },
            { id: 'name', label: 'Name', path: [{ field: 'name' }] },
            {
                id: 'customer',
                label: 'Customer',
                path: [{ link: 'sales', mode: 'nest' }, { field: 'customer' }],
            },
            {
                id: 'amount',
                label: 'Amount',
                path: [{ link: 'sales', mode: 'nest' }, { field: 'amount' }],
            },
            {
                id: 'again',
                label: 'Same team’s customer',
                path: [
                    { link: 'sales', mode: 'nest' },
                    { link: 'team' },
                    { link: 'sales', mode: 'nest' },
                    { field: 'customer' },
                ],
            },
            {
                id: 'againAmount',
                label: 'Same team’s amount',
                path: [
                    { link: 'sales', mode: 'nest' },
                    { link: 'team' },
                    { link: 'sales', mode: 'nest' },
                    { field: 'amount' },
                ],
            },
        ],
        groups: [{ id: 'byRegion', col: 'region' }],
    }

    it('never offers Leave blank on the first column of a nest level', () => {
        const draft = draftFromSpec(NESTED_SALES, META, CATALOG)
        expect(offered(draft)).toEqual([false, true, false, true, false, true])
        const byName = labelled({ path: [{ field: 'name' }] })
        expect(offered({ ...draft, detailLabel: byName })).toEqual([
            true,
            true,
            false,
            true,
            false,
            true,
        ])
        const blankCustomer = draft.columns.map((column, i) =>
            i === 2 ? { ...column, detail: 'blank' as const } : column
        )
        expect(issueAt({ ...draft, columns: blankCustomer }, 'columns.2.detail')).toBeDefined()
        const blankAmount = draft.columns.map((column, i) =>
            i === 3 ? { ...column, detail: 'blank' as const } : column
        )
        expect(issueAt({ ...draft, columns: blankAmount }, 'columns.3.detail')).toBeUndefined()
    })
})

// A team's sales before the period: the opening of a running balance (F1 sum, F3 bound).
const OPEN_BALANCE: SpecNode = {
    op: 'coalesce',
    args: [
        {
            op: 'lookup',
            source: SALES_KEY,
            where: {
                op: 'and',
                args: [
                    {
                        op: 'eq',
                        args: [
                            { path: [{ link: 'team' }] },
                            { record: 'byTeam', path: [{ field: 'id' }] },
                        ],
                    },
                    {
                        op: 'lt',
                        args: [{ path: [{ field: 'day' }] }, { param: 'period', bound: 'from' }],
                    },
                ],
            },
            value: { path: [{ field: 'amount' }] },
            pick: 'sum',
        },
        { value: 0 },
    ],
}

const V3: ReportSpec = {
    version: CURRENT_SPEC_VERSION,
    source: SALES_KEY,
    params: [{ id: 'period', type: 'dateRange', label: 'Period', default: { preset: 'allDates' } }],
    columns: [
        { id: 'team', label: 'Team', path: [{ link: 'team' }] },
        { id: 'day', label: 'Day', path: [{ field: 'day' }] },
        { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
        {
            id: 'sameDay',
            label: 'Same day',
            formula: {
                op: 'lookup',
                source: SALES_KEY,
                where: {
                    op: 'eq',
                    args: [{ path: [{ field: 'day' }] }, { outer: [{ field: 'day' }] }],
                },
                value: { path: [{ field: 'id' }] },
                pick: 'count',
            },
        },
        {
            id: 'balance',
            label: 'Balance',
            formula: {
                op: 'add',
                args: [OPEN_BALANCE, { op: 'runningSum', args: [{ path: [{ field: 'amount' }] }] }],
            },
            rollup: {
                op: 'add',
                args: [OPEN_BALANCE, { op: 'sum', args: [{ path: [{ field: 'amount' }] }] }],
            },
        },
    ],
    filter: { op: 'between', args: [{ path: [{ field: 'day' }] }, { param: 'period' }] },
    sort: [{ col: 'day' }],
    groups: [
        {
            id: 'byTeam',
            col: 'team',
            subtotals: true,
            open: true,
            opening: { label: 'Before the period', cells: { balance: OPEN_BALANCE } },
        },
    ],
}

const BALANCE = 4

describe('spec version 3 in the builder', () => {
    it('keeps every v3 part through the draft and writes the current version', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(draft.columns[3]).toMatchObject({ kind: 'formula', formula: { kind: 'editable' } })
        expect(draft.columns[BALANCE]?.rollup).toEqual({
            kind: 'editable',
            node: V3.columns[BALANCE]?.rollup,
        })
        expect(draft.groups[0]?.opening).toEqual({
            label: 'Before the period',
            cells: { balance: { kind: 'editable', node: OPEN_BALANCE } },
        })
        const saved = specFromDraft(draft, CATALOG)
        expect(saved.version).toBe(CURRENT_SPEC_VERSION)
        expect(saved).toEqual(V3)
        expect(JSON.stringify(saved)).toBe(JSON.stringify(V3))
    })

    it('keeps a rollup or an opening cell the editor cannot show read-only and saves it unchanged', () => {
        const odd: SpecNode = { op: 'shout', args: [] }
        const spec: ReportSpec = {
            ...V3,
            columns: V3.columns.map((c, i) => (i === BALANCE ? { ...c, rollup: odd } : c)),
            groups: [
                {
                    ...(V3.groups?.[0] ?? { id: 'byTeam', col: 'team' }),
                    opening: { label: 'Before', cells: { amount: odd } },
                },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.columns[BALANCE]?.rollup).toEqual({ kind: 'fixed', node: odd })
        expect(draft.groups[0]?.opening?.cells.amount).toEqual({ kind: 'fixed', node: odd })
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    it('"Start each group with a row" writes the opening with its label and only the cells set', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const off = { ...draft, groups: draft.groups.map(g => ({ ...g, opening: null })) }
        expect(specFromDraft(off, CATALOG).groups?.[0]).not.toHaveProperty('opening')
        const bare = openingDraft('Opening')
        expect(bare).toEqual({ label: 'Opening', cells: {} })
        const on = (opening: ReturnType<typeof openingDraft>) => ({
            ...draft,
            groups: draft.groups.map(g => ({ ...g, opening })),
        })
        expect(specFromDraft(on(bare), CATALOG).groups?.[0]?.opening).toEqual({ label: 'Opening' })
        const withCell = setOpeningCell(bare, 'balance', { kind: 'editable', node: OPEN_BALANCE })
        expect(specFromDraft(on(withCell), CATALOG).groups?.[0]?.opening).toEqual({
            label: 'Opening',
            cells: { balance: OPEN_BALANCE },
        })
        expect(setOpeningCell(withCell, 'balance', null)).toEqual(bare)
    })

    it('keeps an opening label value and its bucket through the draft, and the param it reads', () => {
        const labelValue: SpecNode = { param: 'period', bound: 'from' }
        const opening = {
            label: 'Balance before {value}',
            labelValue,
            labelBucket: 'month' as const,
            cells: { balance: OPEN_BALANCE },
        }
        const spec: ReportSpec = {
            ...V3,
            groups: [{ ...(V3.groups?.[0] ?? { id: 'byTeam', col: 'team' }), opening }],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(draft.groups[0]?.opening?.labelBucket).toBe('month')
        expect(draft.groups[0]?.opening?.labelValue?.node).toEqual(opening.labelValue)
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(spec))
        expect(draftIssues(draft, CATALOG).filter(issue => issue.path[2] === 'opening')).toEqual([])
        // Nothing but the label value reads the param: it stays.
        const { filter: _filter, ...noFilter } = spec
        const onlyLabelSpec: ReportSpec = {
            ...noFilter,
            columns: spec.columns.filter(c => c.id !== 'balance'),
            groups: [
                {
                    ...(spec.groups?.[0] ?? { id: 'byTeam', col: 'team' }),
                    opening: { ...opening, cells: {} },
                },
            ],
        }
        const onlyLabel = draftFromSpec(onlyLabelSpec, META, CATALOG)
        expect(keptParams(onlyLabel).map(p => p.id)).toEqual(['period'])
    })

    it('flags an opening label whose {value} does not fit its label value', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const from: FormulaDraft = { kind: 'fixed', node: { param: 'period', bound: 'from' } }
        const issueOf = (label: string, labelValue?: FormulaDraft) => {
            const opening = { label, cells: {}, ...(labelValue ? { labelValue } : {}) }
            const labelled = { ...draft, groups: draft.groups.map(g => ({ ...g, opening })) }
            return draftIssues(labelled, CATALOG).find(
                issue => issue.path.join('.') === 'groups.0.opening.label'
            )?.message
        }
        expect(issueOf('Balance before {value}', from)).toBeUndefined()
        expect(issueOf('Balance before')).toBeUndefined()
        expect(issueOf('Balance before', from)).toBe(
            'Write {value} once, where the row’s value goes'
        )
        expect(issueOf('{value} to {value}', from)).toBe(
            'Write {value} once, where the row’s value goes'
        )
        expect(issueOf(' {value} ', from)).toBe('Write some text besides {value}')
        expect(issueOf('Balance before {value}')).toBe(
            'This row has no value to name: take {value} out of the label'
        )
    })

    it('shows a bad opening label together with a bad opening cell, each at its own path', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const from: FormulaDraft = { kind: 'fixed', node: { param: 'period', bound: 'from' } }
        const opening = setOpeningCell(
            { label: 'Balance before', labelValue: from, cells: {} },
            'team',
            { kind: 'editable', node: { value: null } }
        )
        const both = { ...draft, groups: draft.groups.map(g => ({ ...g, opening })) }
        const issues = draftIssues(both, CATALOG).filter(issue => issue.path[2] === 'opening')
        expect(issues).toEqual([
            {
                path: ['groups', 0, 'opening', 'label'],
                message: 'Write {value} once, where the row’s value goes',
            },
            {
                path: ['groups', 0, 'opening', 'cells', 'team'],
                message: "The opening row's label fills the first column",
            },
        ])
    })

    it('"A formula" on group and total rows writes the column rollup, and the total takes it out', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const sum: SpecNode = { op: 'sum', args: [{ path: [{ field: 'amount' }] }] }
        const withRollup = (rollup: FormulaDraft | null) => ({
            ...draft,
            columns: draft.columns.map((c, i) => (i === 2 ? { ...c, rollup } : c)),
        })
        expect(
            specFromDraft(withRollup({ kind: 'editable', node: sum }), CATALOG).columns[2]
        ).toEqual({
            id: 'amount',
            label: 'Amount',
            path: [{ field: 'amount' }],
            aggregate: 'sum',
            rollup: sum,
        })
        expect(specFromDraft(withRollup(null), CATALOG).columns[2]).not.toHaveProperty('rollup')
    })

    it('flags a rollup with totals of the rows shown, an empty opening label and an opening cell on the first column', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const rowsTotal = {
            ...draft,
            columns: draft.columns.map((c, i) =>
                i === BALANCE ? { ...c, total: 'rows' as const } : c
            ),
        }
        expect(draftIssues(rowsTotal, CATALOG)).toContainEqual({
            path: ['columns', BALANCE, 'rollup'],
            message:
                "Totals that add the rows shown cannot also show a formula: choose Recompute from all rows, or the column's total",
        })
        const unlabelled = {
            ...draft,
            groups: draft.groups.map(g => ({ ...g, opening: { label: '', cells: {} } })),
        }
        const parsed = builderSchema(CATALOG).safeParse(unlabelled)
        expect(parsed.success).toBe(false)
        expect(parsed.error?.issues).toContainEqual(
            expect.objectContaining({
                path: ['groups', 0, 'opening', 'label'],
                message: 'Enter a label',
            })
        )
        const onLabel = {
            ...draft,
            groups: draft.groups.map(g => ({
                ...g,
                opening: setOpeningCell(openingDraft('Opening'), 'team', {
                    kind: 'editable',
                    node: { value: null },
                }),
            })),
        }
        expect(draftIssues(onLabel, CATALOG)).toContainEqual({
            path: ['groups', 0, 'opening', 'cells', 'team'],
            message: "The opening row's label fills the first column",
        })
    })

    it('keeps a param that only a rollup, an opening cell or a range bound reads', () => {
        const draft = draftFromSpec(V3, META, CATALOG)
        const plain = (columns: typeof draft.columns) => columns.map(c => ({ ...c, rollup: null }))
        const unread = {
            ...draft,
            filter: emptyGroup(),
            columns: plain(draft.columns).filter(c => c.id !== 'balance'),
            groups: draft.groups.map(g => ({ ...g, opening: null })),
        }
        expect(keptParams(unread)).toEqual([])
        const balance = draft.columns[BALANCE]
        if (balance?.kind !== 'formula') throw new Error('V3 has a balance formula column')
        const byRollup = {
            ...unread,
            columns: [
                ...unread.columns,
                { ...balance, formula: { kind: 'editable' as const, node: { value: 0 } } },
            ],
        }
        expect(keptParams(byRollup).map(p => p.id)).toEqual(['period'])
        const byOpening = { ...unread, groups: draft.groups }
        expect(keptParams(byOpening).map(p => p.id)).toEqual(['period'])
        const bound: SpecNode = { param: 'period', bound: 'to' }
        const byBound = {
            ...unread,
            detailLabel: { kind: 'editable' as const, node: bound },
        }
        expect(keptParams(byBound).map(p => p.id)).toEqual(['period'])
    })

    // bind.go groupsAndPivot: an unbucketed group's column names the group, so its
    // group and total rows show the group, never a formula.
    it('flags a rollup on a column a group is grouped by with no bucket', () => {
        const byMonth = { id: 'byMonth', col: 'day', bucket: 'month' as const }
        const draft = draftFromSpec(
            { ...V3, groups: [...(V3.groups ?? []), byMonth] },
            META,
            CATALOG
        )
        const sum: FormulaDraft = { kind: 'editable', node: { value: 1 } }
        const rollupOn = (index: number) => ({
            ...draft,
            columns: draft.columns.map((c, i) => (i === index ? { ...c, rollup: sum } : c)),
        })
        expect(draftIssues(rollupOn(0), CATALOG)).toContainEqual({
            path: ['columns', 0, 'rollup'],
            message: 'A column a group is grouped by shows the group on its total rows',
        })
        expect(issuePaths(rollupOn(1))).not.toContain('columns.1.rollup')
    })

    // bind.go opening: a child row column has no cell on its level's opening row.
    it('flags an opening cell on a child row column', () => {
        const spec: ReportSpec = {
            version: CURRENT_SPEC_VERSION,
            source: TEAMS_KEY,
            columns: [
                { id: 'region', label: 'Region', path: [{ field: 'region' }] },
                { id: 'name', label: 'Name', path: [{ field: 'name' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ link: 'sales', mode: 'nest' }, { field: 'amount' }],
                },
            ],
            groups: [
                {
                    id: 'byRegion',
                    col: 'region',
                    open: true,
                    opening: { label: 'Before', cells: { name: { value: 'x' } } },
                },
            ],
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(issuePaths(draft)).not.toContain('groups.0.opening.cells.name')
        const nested = {
            ...draft,
            groups: draft.groups.map(g => ({
                ...g,
                opening: setOpeningCell(openingDraft('Before'), 'amount', {
                    kind: 'editable',
                    node: { value: 0 },
                }),
            })),
        }
        expect(draftIssues(nested, CATALOG)).toContainEqual({
            path: ['groups', 0, 'opening', 'cells', 'amount'],
            message: 'A child row column has no opening cell',
        })
    })
})

describe('the cells the builder shows on an opening row', () => {
    const nestDraft = () =>
        draftFromSpec(
            {
                version: CURRENT_SPEC_VERSION,
                source: TEAMS_KEY,
                columns: [
                    { id: 'region', label: 'Region', path: [{ field: 'region' }] },
                    { id: 'name', label: 'Name', path: [{ field: 'name' }] },
                    {
                        id: 'amount',
                        label: 'Amount',
                        path: [{ link: 'sales', mode: 'nest' }, { field: 'amount' }],
                    },
                ],
            },
            META,
            CATALOG
        )
    const value: FormulaDraft = { kind: 'editable', node: { value: 0 } }

    it('offers each own-row column after the first, and no child row column', () => {
        expect(openingCellRows(nestDraft().columns, openingDraft('Before'))).toEqual([
            { col: 'name', label: 'Name', isStale: false },
        ])
    })

    // A cell Save refuses stays in view after the offered ones, so it can be removed.
    it('keeps a cell in the first column, a child row column or a gone column as stale', () => {
        const opening = ['region', 'amount', 'gone', 'name'].reduce(
            (o, col) => setOpeningCell(o, col, value),
            openingDraft('Before')
        )
        expect(openingCellRows(nestDraft().columns, opening)).toEqual([
            { col: 'name', label: 'Name', isStale: false },
            { col: 'region', label: 'Region', isStale: true },
            { col: 'amount', label: 'Amount', isStale: true },
            { col: 'gone', label: 'gone', isStale: true },
        ])
    })
})

describe('the desktop arrangement in the builder', () => {
    it('starts a desktop layout that places every column', () => {
        const layout = startingLayout('desktop', V3.columns)
        expect(layout.width).toBe('desktop')
        expect(layout.cells.map(c => c.col)).toEqual(V3.columns.map(c => c.id))
        expect(placeCells(layout.tracks, layout.cells)).not.toHaveProperty('problem')
    })

    it('keeps a desktop layout through the draft as it keeps a tablet one', () => {
        for (const width of ['desktop', 'tablet'] as const) {
            const spec: ReportSpec = {
                ...V3,
                display: { layouts: [startingLayout(width, V3.columns)] },
            }
            expect(specFromDraft(draftFromSpec(spec, META, CATALOG), CATALOG)).toEqual(spec)
        }
    })

    it('names a desktop problem at its layout as it does for a tablet', () => {
        for (const width of ['desktop', 'tablet'] as const) {
            const layout = { width, tracks: 3, cells: [{ col: 'nosuch', line: 1 }] }
            expect(displayIssues({ layouts: [layout] }, ['team'])).toEqual([
                {
                    path: ['display', 'layouts', 0, 'cells', 0, 'col'],
                    message: 'the report has no column "nosuch"',
                },
            ])
        }
    })
})

describe('column fit in the builder', () => {
    const FIT_SPEC: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
            { id: 'amount', label: 'Amount', path: [{ field: 'amount' }] },
        ],
        display: {
            oneLine: { minWidth: '1040px' },
            columns: {
                amount: { flexGrow: 0 },
                customer: {
                    minWidth: '7.5ch',
                    whiteSpace: 'normal',
                    lineClamp: 2,
                    overflowWrap: 'anywhere',
                },
            },
            layouts: [
                {
                    width: 'tablet',
                    minWidth: '600px',
                    tracks: 2,
                    cells: [
                        { col: 'customer', line: 1, span: 2 },
                        { col: 'amount', line: 2 },
                    ],
                },
            ],
        },
    }

    it('keeps the one-line width, every column fit and a layout gate through the draft', () => {
        const draft = draftFromSpec(FIT_SPEC, META, CATALOG)
        expect(draft.columns[0]?.fit).toEqual({
            minWidth: '7.5ch',
            whiteSpace: 'normal',
            lineClamp: 2,
            overflowWrap: 'anywhere',
        })
        expect(draft.display.oneLine).toEqual({ minWidth: '1040px' })
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        // A save that changes nothing writes the same bytes.
        expect(JSON.stringify(specFromDraft(draft, CATALOG))).toBe(JSON.stringify(FIT_SPEC))
    })

    it('keeps a column set to break long words through the draft', () => {
        const breaks: ColumnFit = { whiteSpace: 'normal', lineClamp: 2, overflowWrap: 'anywhere' }
        const spec: ReportSpec = {
            ...FIT_SPEC,
            display: { columns: { customer: breaks } },
        }
        const draft = draftFromSpec(spec, META, CATALOG)
        expect(draft.columns[0]?.fit).toEqual(breaks)
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(specFromDraft(draft, CATALOG).display?.columns?.customer).toEqual(breaks)
        expect(tidyFit(breaks)).toEqual(breaks)
    })

    it('writes each fit in the engine order, the columns in byte order, and no empty fit', () => {
        const draft = draftFromSpec(FIT_SPEC, META, CATALOG)
        const shuffled: ColumnFit = {
            flexGrow: 1,
            overflowWrap: 'anywhere',
            lineClamp: 2,
            textOverflow: 'ellipsis',
            whiteSpace: 'normal',
            minWidth: '7.5ch',
        }
        const columns = draft.columns.map(column =>
            column.id === 'customer' ? { ...column, fit: shuffled } : { ...column, fit: {} }
        )
        const saved = specFromDraft({ ...draft, columns }, CATALOG)
        // Go's ColumnFit field order: overflowWrap sits between textOverflow and flexGrow.
        expect(JSON.stringify(saved.display?.columns)).toBe(
            '{"customer":{"minWidth":"7.5ch","whiteSpace":"normal","lineClamp":2,' +
                '"textOverflow":"ellipsis","overflowWrap":"anywhere","flexGrow":1}}'
        )
    })

    it('writes no display when nothing is set, and keeps an empty one the spec spelled out', () => {
        const plain = { ...FIT_SPEC, display: undefined }
        expect(specFromDraft(draftFromSpec(plain, META, CATALOG), CATALOG).display).toBeUndefined()
        const spelled = { ...FIT_SPEC, display: {} }
        expect(specFromDraft(draftFromSpec(spelled, META, CATALOG), CATALOG).display).toEqual({})
    })

    it('tidies a fit: engine order, no unset setting, undefined when empty', () => {
        expect(tidyFit({ flexGrow: 2, width: '10ch', minWidth: undefined })).toEqual({
            width: '10ch',
            flexGrow: 2,
        })
        expect(JSON.stringify(tidyFit({ flexGrow: 2, width: '10ch' }))).toBe(
            '{"width":"10ch","flexGrow":2}'
        )
        expect(tidyFit({})).toBeUndefined()
        expect(tidyFit(undefined)).toBeUndefined()
    })
})

function issuePaths(draft: BuilderDraft) {
    return draftIssues(draft, CATALOG).map(i => i.path.join('.'))
}

describe('column fit choices', () => {
    const META = { title: 'Sales', description: '' }
    const spec: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
            { id: 'amount', label: 'Amount', path: [{ field: 'amount' }] },
        ],
    }
    const draft = draftFromSpec(spec, META, CATALOG)
    const withFits = (customer: ColumnFit | undefined, amount: ColumnFit | undefined) => ({
        ...draft,
        columns: draft.columns.map(column =>
            columnWithFit(column, column.id === 'customer' ? customer : amount)
        ),
    })

    it('lets text narrow and wrap', () => {
        const ok = withFits(
            { minWidth: '12ch', whiteSpace: 'normal', lineClamp: 2 },
            { minWidth: 'max-content', flexGrow: 2 }
        )
        expect(draftIssues(ok, CATALOG)).toEqual([])
        expect(builderSchema(CATALOG).safeParse(ok).success).toBe(true)
    })

    it('takes every fit on a figure', () => {
        const fitted = withFits(undefined, {
            width: '10ch',
            minWidth: '6ch',
            maxWidth: '20ch',
            whiteSpace: 'normal',
            lineClamp: 2,
        })
        expect(draftIssues(fitted, CATALOG)).toEqual([])
        expect(builderSchema(CATALOG).safeParse(fitted).success).toBe(true)
    })

    it('clears an empty fit', () => {
        const [customer] = draft.columns
        if (!customer) throw new Error('no column')
        expect(columnWithFit(customer, { flexGrow: undefined }).fit).toBeUndefined()
        expect(columnWithFit(customer, { flexGrow: 0, minWidth: '8ch' }).fit).toEqual({
            minWidth: '8ch',
            flexGrow: 0,
        })
    })

    it('puts a layout minWidth where the engine writes it', () => {
        const layout = startingLayout('tablet', [{ id: 'customer' }, { id: 'amount' }], 2)
        expect(Object.keys(layoutWithMinWidth(layout, '600px'))).toEqual([
            'width',
            'minWidth',
            'tracks',
            'cells',
        ])
        expect(layoutWithMinWidth({ ...layout, minWidth: '600px' }, undefined)).toEqual(layout)
    })
})

const STATEMENT: ReportSpec = {
    version: 4,
    source: SALES_KEY,
    params: [{ id: 'asOf', type: 'asOf', label: 'As of' }],
    columns: [
        { id: 'team', label: 'Team', path: [{ link: 'team' }] },
        {
            id: 'amount',
            label: 'Current',
            path: [{ field: 'amount' }],
            aggregate: 'sum',
            heading: { param: 'asOf' },
        },
        { id: 'status', label: 'Status', path: [{ field: 'status' }], hidden: true },
    ],
    groups: [
        { id: 'side', col: 'status', subtotals: true, open: true },
        { id: 'byTeam', col: 'team', blank: 'skip', hideEmpty: true },
        { id: 'leaf', col: 'team' },
    ],
    layout: [
        { section: 'open', title: 'Open', key: 'open' },
        {
            row: 'adj',
            label: 'Adjustments',
            within: 'open',
            // A row inside a section cannot read it (layout.go subtotal).
            cells: { amount: { value: 5 } },
        },
    ],
}

describe('statement fields in the builder', () => {
    it('keeps blank, hideEmpty, heading, hidden, within and cells through a round trip', () => {
        expect(specFromDraft(draftFromSpec(STATEMENT, META, CATALOG), CATALOG)).toEqual(STATEMENT)
    })

    it('reads each field into the draft', () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        expect(draft.groups[1]).toMatchObject({ blank: 'skip', hideEmpty: true })
        expect(draft.columns[1]?.heading).not.toBeNull()
        expect(draft.columns[2]?.hidden).toBe(true)
        const row = draft.layout[1]
        expect(row?.kind === 'row' && row.within).toBe('open')
        expect(row?.kind === 'row' && Object.keys(row.cells ?? {})).toEqual(['amount'])
        const cleared = {
            ...draft,
            groups: draft.groups.map(g => ({ ...g, blank: 'group' as const, hideEmpty: false })),
        }
        const spec = specFromDraft(cleared, CATALOG)
        expect(spec.groups?.[1]?.blank).toBeUndefined()
        expect(spec.groups?.[1]?.hideEmpty).toBeUndefined()
    })

    it('shows the heading control past column 0, or on column 0 while it holds one', () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        expect(showsHeading(draft, 0)).toBe(false)
        expect(showsHeading(draft, 1)).toBe(true)
        const first = {
            ...draft,
            columns: draft.columns.map((c, i) =>
                i === 0 ? { ...c, heading: { ...NEW_ZERO } } : c
            ),
        }
        expect(showsHeading(first, 0)).toBe(true)
        expect(showsHeading(draft, 9)).toBe(false)
    })

    it('drops an empty within, so "After the sections" writes none', () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        const cleared = {
            ...draft,
            layout: draft.layout.map(item =>
                item.kind === 'row' ? { ...item, within: '' } : item
            ),
        }
        const row = specFromDraft(cleared, CATALOG).layout?.[1]
        expect(row).not.toHaveProperty('within')
    })

    it('keeps a cell formula it cannot edit read-only and unchanged', () => {
        const fixed: ReportSpec = {
            ...STATEMENT,
            layout: [
                STATEMENT.layout?.[0] ?? { section: 'open' },
                {
                    row: 'adj',
                    label: 'Adjustments',
                    within: 'open',
                    // An operator the editor cannot write (as draft.test.ts:1516 uses).
                    cells: { amount: { op: 'shout', args: [] } },
                },
            ],
        }
        const draft = draftFromSpec(fixed, META, CATALOG)
        const row = draft.layout[1]
        expect(row?.kind === 'row' && row.cells?.amount?.kind).toBe('fixed')
        expect(specFromDraft(draft, CATALOG)).toEqual(fixed)
    })

    it('offers each control only where the engine accepts its field', () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        // Rows with no <col>: not on the first or last level, not on a bucket.
        expect([0, 1, 2].map(i => offersBlankSkip(draft, i))).toEqual([false, true, false])
        const bucketed = {
            ...draft,
            groups: draft.groups.map((g, i) => (i === 1 ? { ...g, bucket: 'month' as const } : g)),
        }
        expect(offersBlankSkip(bucketed, 1)).toBe(false)
        // Hide a group when every row in it is hidden: not on the last level, nor on
        // a layout's sections, which always show.
        expect([0, 1, 2].map(i => offersHideEmpty(draft, i))).toEqual([false, true, false])
        const noLayout = { ...draft, layout: [] }
        expect([0, 1, 2].map(i => offersHideEmpty(noLayout, i))).toEqual([true, true, false])
        // Use only to group or sort: not the first column, not one display names.
        expect([0, 1, 2].map(i => offersHidden(draft, i))).toEqual([false, true, true])
        const placed = {
            ...draft,
            display: {
                layouts: [
                    { width: 'mobile' as const, tracks: 1, cells: [{ col: 'status', line: 1 }] },
                ],
            },
        }
        expect(offersHidden(placed, 2)).toBe(false)
        // Add a row to this section: only sections earlier in the layout.
        expect(withinChoices(draft, 1)).toEqual(['open'])
        expect(withinChoices(draft, 0)).toEqual([])
        // This column: … on number and amount columns after the first only.
        const types = new Map([
            ['team', 'relation' as const],
            ['amount', 'money' as const],
            ['status', 'select' as const],
        ])
        expect(cellColumnIds(draft, types)).toEqual(['amount'])
        // The engine fills any number column, a percent one too (layout.go computedLeg).
        expect(cellColumnIds(draft, new Map([...types, ['status', 'percent' as const]]))).toEqual([
            'amount',
            'status',
        ])
    })

    it('does not offer hidden on a column an opening row fills', () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        const opened = {
            ...draft,
            columns: draft.columns.map(c => (c.id === 'status' ? { ...c, hidden: false } : c)),
            groups: draft.groups.map((g, i) =>
                i === 0 ? { ...g, opening: { label: 'Before', cells: { status: NEW_ZERO } } } : g
            ),
        }
        expect(offersHidden(opened, 2)).toBe(false)
        expect(offersHidden(opened, 1)).toBe(true)
    })

    it("does not offer hidden on a nest level's first column, which labels its child rows", () => {
        const draft = draftFromSpec(STATEMENT, META, CATALOG)
        const nested = (id: string, field: string) => ({
            ...draft.columns[0],
            kind: 'path' as const,
            id,
            label: id,
            path: [{ link: 'lines', mode: 'nest' as const }, { field }],
            hidden: false,
        })
        const withChildRows = {
            ...draft,
            columns: [...draft.columns, nested('item', 'name'), nested('qty', 'qty')],
        }
        expect(offersHidden(withChildRows, 3)).toBe(false)
        expect(offersHidden(withChildRows, 4)).toBe(true)
    })
})

const NEW_ZERO: FormulaDraft = { kind: 'editable', node: { value: 0 } }

// Like a having a layout no longer offers (LAYOUT_HAVING, showsHaving), a field set
// where bind refuses it is a draft issue, and its control stays in view to clear it.
describe('statement fields set where the engine refuses them', () => {
    const base = () => draftFromSpec(STATEMENT, META, CATALOG)
    const at = (draft: BuilderDraft, path: (string | number)[]) =>
        draftIssues(draft, CATALOG).filter(issue => issue.path.join('.') === path.join('.'))

    it('has no issue where each field is offered', () => {
        expect(draftIssues(base(), CATALOG)).toEqual([])
    })

    it('flags a skip on a level that became the last, and keeps its control in view', () => {
        const draft = base()
        const short = { ...draft, groups: draft.groups.slice(0, 2) }
        expect(offersBlankSkip(short, 1)).toBe(false)
        expect(showsBlankSkip(short, 1)).toBe(true)
        expect(at(short, ['groups', 1, 'blank'])).toEqual([
            {
                path: ['groups', 1, 'blank'],
                message: 'The last level has no level below for its rows to pass to',
            },
        ])
        const cleared = {
            ...short,
            groups: short.groups.map(g => ({ ...g, blank: 'group' as const })),
        }
        expect(at(cleared, ['groups', 1, 'blank'])).toEqual([])
        expect(showsBlankSkip(cleared, 1)).toBe(false)
    })

    it('flags a skip on a bucketed level and on the first level', () => {
        const draft = base()
        const bucketed = {
            ...draft,
            groups: draft.groups.map((g, i) => (i === 1 ? { ...g, bucket: 'month' as const } : g)),
        }
        expect(at(bucketed, ['groups', 1, 'blank'])).toHaveLength(1)
        const first = {
            ...draft,
            groups: draft.groups.map((g, i) => (i === 0 ? { ...g, blank: 'skip' as const } : g)),
        }
        expect(at(first, ['groups', 0, 'blank'])).toHaveLength(1)
    })

    it('flags hideEmpty on a level that became the last, and keeps its control in view', () => {
        const draft = base()
        const short = { ...draft, groups: draft.groups.slice(0, 2) }
        expect(offersHideEmpty(short, 1)).toBe(false)
        expect(showsHideEmpty(short, 1)).toBe(true)
        expect(at(short, ['groups', 1, 'hideEmpty'])).toEqual([
            {
                path: ['groups', 1, 'hideEmpty'],
                message: 'The last level has no child groups to be empty of',
            },
        ])
    })

    it("flags hideEmpty on a layout's sections, and keeps its control in view", () => {
        const draft = base()
        const sections = {
            ...draft,
            groups: draft.groups.map((g, i) => (i === 0 ? { ...g, hideEmpty: true } : g)),
        }
        expect(showsHideEmpty(sections, 0)).toBe(true)
        expect(at(sections, ['groups', 0, 'hideEmpty'])).toEqual([
            {
                path: ['groups', 0, 'hideEmpty'],
                message: "A layout's sections always show: hide empty groups on a deeper level",
            },
        ])
    })

    it('flags a row inside a section that reads that section', () => {
        const draft = base()
        const reads = { kind: 'editable' as const, node: { subtotal: 'open' } }
        const readsOwn = {
            ...draft,
            layout: draft.layout.map(item =>
                item.kind === 'row' ? { ...item, formula: reads, cells: { amount: reads } } : item
            ),
        }
        const message = 'A row inside a section adds to it, so it cannot read that section'
        expect(at(readsOwn, ['layout', 1, 'formula'])).toEqual([
            { path: ['layout', 1, 'formula'], message },
        ])
        expect(at(readsOwn, ['layout', 1, 'cells', 'amount'])).toEqual([
            { path: ['layout', 1, 'cells', 'amount'], message },
        ])
    })

    it('flags hidden on a column shown after all, and keeps its control in view', () => {
        const draft = base()
        const placed = {
            ...draft,
            display: {
                layouts: [
                    { width: 'mobile' as const, tracks: 1, cells: [{ col: 'status', line: 1 }] },
                ],
            },
        }
        expect(showsHidden(placed, 2)).toBe(true)
        expect(at(placed, ['columns', 2, 'hidden'])).toHaveLength(1)
        const opened = {
            ...draft,
            groups: draft.groups.map((g, i) =>
                i === 0 ? { ...g, opening: { label: 'Before', cells: { status: NEW_ZERO } } } : g
            ),
        }
        expect(at(opened, ['columns', 2, 'hidden'])).toEqual([
            {
                path: ['columns', 2, 'hidden'],
                message: 'A hidden column is never shown, so its opening cell would not show',
            },
        ])
        const firstHidden = {
            ...draft,
            columns: draft.columns.map((c, i) => (i === 0 ? { ...c, hidden: true } : c)),
        }
        expect(at(firstHidden, ['columns', 0, 'hidden'])).toHaveLength(1)
        const unhidden = {
            ...placed,
            columns: placed.columns.map(c => ({ ...c, hidden: false })),
        }
        expect(at(unhidden, ['columns', 2, 'hidden'])).toEqual([])
        expect(showsHidden(unhidden, 2)).toBe(false)
    })

    it('flags a row cell in a column it cannot fill', () => {
        const draft = base()
        const withCells = (cells: Record<string, FormulaDraft>) => ({
            ...draft,
            layout: draft.layout.map(item => (item.kind === 'row' ? { ...item, cells } : item)),
        })
        for (const col of ['team', 'status', 'gone']) {
            expect(at(withCells({ [col]: NEW_ZERO }), ['layout', 1, 'cells', col])).toHaveLength(1)
        }
        expect(at(withCells({ amount: NEW_ZERO }), ['layout', 1, 'cells', 'amount'])).toEqual([])
    })
})

describe('a percent of a section in the draft', () => {
    const SHARE_META = { title: 'Shares', description: '' }
    const shareSpec = (share: SpecNode): ReportSpec => ({
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'status', label: 'Status', path: [{ field: 'status' }] },
            { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
            { id: 'share', label: 'Share', formula: share },
        ],
        groups: [{ id: 'byStatus', col: 'status', subtotals: true }],
        layout: [
            { section: 'open', title: 'Open', key: 'open' },
            { section: 'paid', title: 'Paid', key: 'paid' },
            {
                row: 'gap',
                label: 'Open less paid',
                formula: { op: 'sub', args: [{ subtotal: 'open' }, { subtotal: 'paid' }] },
            },
        ],
    })
    const SHARE_NODE: SpecNode = {
        op: 'percentOfSection',
        args: [{ col: 'amount' }],
        subtotal: 'open',
        scale: 1,
    }

    it('edits a percent of a section and saves it as it was read', () => {
        const spec = shareSpec(SHARE_NODE)
        const draft = draftFromSpec(spec, SHARE_META, CATALOG)
        expect(draft.columns[2]).toMatchObject({ kind: 'formula', formula: { kind: 'editable' } })
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    it('keeps a percent of a section it cannot write read-only', () => {
        const spec = shareSpec({ ...SHARE_NODE, args: [{ value: 5 }] })
        const draft = draftFromSpec(spec, SHARE_META, CATALOG)
        expect(draft.columns[2]).toMatchObject({ kind: 'formula', formula: { kind: 'fixed' } })
        expect(specFromDraft(draft, CATALOG)).toEqual(spec)
    })

    // Its cells are filled after the statements run, so a computed row cannot set one.
    it('offers no computed row cell on a percent of a section', () => {
        const draft = draftFromSpec(shareSpec(SHARE_NODE), SHARE_META, CATALOG)
        const types = new Map([
            ['status', 'select' as const],
            ['amount', 'money' as const],
            ['share', 'percent' as const],
        ])
        expect(cellColumnIds(draft, types)).toEqual(['amount'])
    })

    describe('draft issues the server would refuse', () => {
        const issues = (draft: BuilderDraft) =>
            draftIssues(draft, CATALOG).filter(
                issue => issue.path[0] === 'columns' || issue.path[0] === 'sort'
            )
        const base = () => draftFromSpec(shareSpec(SHARE_NODE), SHARE_META, CATALOG)

        it('has none for a valid percent', () => {
            expect(issues(base())).toEqual([])
        })

        it('says a percent has no total', () => {
            const draft = base()
            const columns = draft.columns.map(c =>
                c.id === 'share' ? { ...c, aggregate: 'sum' as const } : c
            )
            expect(issues({ ...draft, columns })).toEqual([
                {
                    path: ['columns', 2, 'aggregate'],
                    message: 'A percent of a section shows each row’s own share: it has no total',
                },
            ])
        })

        it('says when the section is not in the layout', () => {
            const spec = shareSpec({ ...SHARE_NODE, subtotal: 'gone' })
            const gone = draftFromSpec(spec, SHARE_META, CATALOG)
            expect(issues(gone)).toEqual([
                {
                    path: ['columns', 2, 'formula'],
                    message: 'The layout has no section "gone": choose a section',
                },
            ])
        })

        it('says when another formula reads a percent of a section', () => {
            const draft = base()
            const reader = {
                kind: 'formula' as const,
                id: 'twice',
                label: 'Twice',
                aggregate: '' as const,
                scale: null,
                format: '',
                total: 'recompute' as const,
                explicitTotal: false,
                labelField: '',
                formula: {
                    kind: 'editable' as const,
                    node: { op: 'mul', args: [{ col: 'share' }, { value: 2 }] },
                },
            }
            expect(issues({ ...draft, columns: [...draft.columns, reader] })).toEqual([
                {
                    path: ['columns', 3, 'formula'],
                    message:
                        'No formula reads "Share": a percent of a section is filled after the report’s totals',
                },
            ])
        })
    })
})

describe('a pivot over a whole period', () => {
    const PERIOD_META = { title: 'Sales', description: '' }
    const RANGED: ReportSpec = {
        ...RICH,
        pivot: {
            path: [{ field: 'day' }],
            bucket: 'month',
            cell: 'amount',
            maxColumns: 12,
            range: 'period',
            order: 'spec',
        },
    }
    const issueAt = (draft: BuilderDraft, path: string) =>
        draftIssues(draft, CATALOG).find(issue => issue.path.join('.') === path)?.message

    it("keeps a pivot's range and its total after the pivot columns", () => {
        const draft = draftFromSpec(RANGED, PERIOD_META, CATALOG)
        expect(draft.pivot).toMatchObject({ range: 'period', totalAfter: true })
        expect(specFromDraft(draft, CATALOG)).toEqual(RANGED)
        const plain = draftFromSpec(RICH, PERIOD_META, CATALOG)
        expect(plain.pivot).toMatchObject({ range: '', totalAfter: false })
    })

    it("says when a pivot range or the total's place cannot be saved", () => {
        const draft = draftFromSpec(RANGED, PERIOD_META, CATALOG)
        expect(issueAt(draft, 'pivot.range')).toBeUndefined()
        expect(issueAt(draft, 'pivot.totalAfter')).toBeUndefined()
        const unknown = { ...draft, pivot: { ...draft.pivot, range: 'gone' } }
        expect(issueAt(unknown, 'pivot.range')).toBe('Choose a date range')
        const noBucket = { ...draft, pivot: { ...draft.pivot, bucket: '' as const } }
        expect(issueAt(noBucket, 'pivot.range')).toBe(
            'Choose By: day, month, quarter, year or fiscal year'
        )
        // The first column labels the rows, so the pivot columns cannot come before it.
        const first = { ...draft, pivot: { ...draft.pivot, cell: 'status' } }
        expect(issueAt(first, 'pivot.totalAfter')).toBe(
            'The first column labels the rows: choose another column for the cells'
        )
    })
})

// G2: a column totals only up to a group level; the outer levels and the Total
// leave it blank (spec.go Column.BlankAbove).
describe('a column totalled up to a group', () => {
    const UP_TO_TEAM: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
            { id: 'status', label: 'Status', path: [{ field: 'status' }] },
            { id: 'team', label: 'Team', path: [{ link: 'team' }] },
            {
                id: 'amount',
                label: 'Amount',
                path: [{ field: 'amount' }],
                aggregate: 'sum',
                blankAbove: 'byTeam',
            },
        ],
        groups: [
            { id: 'byStatus', col: 'status' },
            { id: 'byTeam', col: 'team' },
        ],
    }
    const issuePaths = (draft: BuilderDraft) => {
        const parsed = builderSchema(CATALOG).safeParse(draft)
        return parsed.success ? [] : parsed.error.issues.map(issue => issue.path.join('.'))
    }

    it('reads blankAbove from a spec and writes it back; a spec without it stays without', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        expect(draft.columns[3]?.blankAbove).toBe('byTeam')
        expect(issuePaths(draft)).toEqual([])
        expect(specFromDraft(draft, CATALOG)).toEqual(UP_TO_TEAM)
        const amount = {
            id: 'amount',
            label: 'Amount',
            path: [{ field: 'amount' }],
            aggregate: 'sum' as const,
        }
        const without = { ...UP_TO_TEAM, columns: [...UP_TO_TEAM.columns.slice(0, 3), amount] }
        const saved = specFromDraft(draftFromSpec(without, META, CATALOG), CATALOG)
        expect(saved.columns[3]).not.toHaveProperty('blankAbove')
    })

    it('parses blankAbove on a spec column, and a column without it', () => {
        expect(specColumnSchema.parse(UP_TO_TEAM.columns[3]).blankAbove).toBe('byTeam')
        expect(specColumnSchema.parse(UP_TO_TEAM.columns[0])).not.toHaveProperty('blankAbove')
    })

    it('writes "Up to <group>" as the group id and "On every row" as no key', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        expect(blankAboveChoices(draft)).toEqual([
            { id: 'byStatus', label: 'Up to Status' },
            { id: 'byTeam', label: 'Up to Team' },
        ])
        const everyRow = { ...draft, columns: withBlankAbove(draft.columns, 3, undefined) }
        expect(specFromDraft(everyRow, CATALOG).columns[3]).not.toHaveProperty('blankAbove')
        const upToStatus = { ...draft, columns: withBlankAbove(draft.columns, 3, 'byStatus') }
        expect(specFromDraft(upToStatus, CATALOG).columns[3]?.blankAbove).toBe('byStatus')
    })

    it('is offered only on a grouped report, never with a rollup, a rows total or on a pivot cell', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        expect(offersBlankAbove(draft, 3)).toBe(true)
        expect(offersBlankAbove({ ...draft, groups: [] }, 3)).toBe(false)
        const set = (patch: Partial<ColumnDraft>) => ({
            ...draft,
            columns: draft.columns.map((c, i) =>
                i === 3 ? ({ ...c, ...patch } as ColumnDraft) : c
            ),
        })
        expect(offersBlankAbove(set({ total: 'rows' }), 3)).toBe(false)
        expect(offersBlankAbove(set({ rollup: { kind: 'editable', node: { value: 0 } } }), 3)).toBe(
            false
        )
        expect(
            offersBlankAbove({ ...draft, pivot: { ...draft.pivot, on: true, cell: 'amount' } }, 3)
        ).toBe(false)
        // A column a group groups by shows the group on its total rows.
        expect(offersBlankAbove(draft, 2)).toBe(false)
    })

    it('refuses what the engine refuses, a removed group included (Review Focus 3)', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        expect(issuePaths({ ...draft, groups: draft.groups.slice(0, 1) })).toContain(
            'columns.3.blankAbove'
        )
        const rows = {
            ...draft,
            columns: draft.columns.map((c, i) => (i === 3 ? { ...c, total: 'rows' as const } : c)),
        }
        expect(issuePaths(rows)).toContain('columns.3.blankAbove')
    })

    // "Totals" is the column's totals, so it is offered on a column that has some: an
    // aggregate or a formula; a text column and the label column have none.
    it('offers Totals only on a column with an aggregate or a formula', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        const aggregate = (index: number, value: ColumnDraft['aggregate']) => ({
            ...draft,
            columns: draft.columns.map((c, i) => (i === index ? { ...c, aggregate: value } : c)),
        })
        expect(offersBlankAbove(draft, 0)).toBe(false)
        expect(offersBlankAbove(aggregate(0, 'count'), 0)).toBe(true)
        expect(offersBlankAbove(aggregate(3, ''), 3)).toBe(false)
        const formula: ColumnDraft = {
            kind: 'formula',
            id: 'twice',
            label: 'Twice',
            formula: {
                kind: 'editable',
                node: { op: 'add', args: [{ col: 'amount' }, { col: 'amount' }] },
            },
            aggregate: '',
            scale: null,
            format: '',
            total: 'recompute',
            explicitTotal: false,
            labelField: '',
        }
        expect(offersBlankAbove({ ...draft, columns: [...draft.columns, formula] }, 4)).toBe(true)
    })

    describe('a column read where it is blank', () => {
        const issues = (draft: BuilderDraft) =>
            draftIssues(draft, CATALOG).map(issue => `${issue.path.join('.')}: ${issue.message}`)
        const twice: SpecNode = { op: 'add', args: [{ col: 'amount' }, { col: 'amount' }] }
        const having = (col: string): SpecNode => ({
            op: 'gt',
            args: [{ col }, { value: 0 }],
        })
        // Status (level 1) › team (level 2); amount is blank above team.
        const spec = (groupHaving: SpecNode | undefined, teamHaving?: SpecNode): ReportSpec => ({
            ...UP_TO_TEAM,
            columns: [
                ...UP_TO_TEAM.columns,
                { id: 'twice', label: 'Twice', formula: twice },
                {
                    id: 'share',
                    label: 'Share',
                    formula: {
                        op: 'percentOfSection',
                        args: [{ col: 'twice' }],
                        subtotal: 'open',
                        scale: 1,
                    },
                },
            ],
            groups: [
                { id: 'byStatus', col: 'status', ...(groupHaving ? { having: groupHaving } : {}) },
                { id: 'byTeam', col: 'team', ...(teamHaving ? { having: teamHaving } : {}) },
            ],
            layout: [{ section: 'open', title: 'Open', key: 'open' }],
        })
        const withoutShare = (s: ReportSpec): ReportSpec => ({
            ...s,
            columns: s.columns.filter(c => c.id !== 'share'),
            layout: [],
        })

        it('flags a having that reads it above its level, directly or through a formula column', () => {
            for (const col of ['amount', 'twice']) {
                const draft = draftFromSpec(withoutShare(spec(having(col))), META, CATALOG)
                expect(issues(draft)).toEqual([
                    expect.stringMatching(/^groups\.0\.having: .*Amount.*Team/),
                ])
            }
        })

        it('lets a having on the level itself read it', () => {
            const draft = draftFromSpec(
                withoutShare(spec(undefined, having('amount'))),
                META,
                CATALOG
            )
            expect(issues(draft)).toEqual([])
        })

        it('flags a percent of a section that reads it past the first group', () => {
            const draft = draftFromSpec(spec(undefined), META, CATALOG)
            expect(issues(draft)).toEqual([
                expect.stringMatching(/^columns\.5\.formula: .*Amount.*Team/),
            ])
            const onFirst = {
                ...UP_TO_TEAM,
                columns: UP_TO_TEAM.columns.map(c =>
                    c.id === 'amount' ? { ...c, blankAbove: 'byStatus' } : c
                ),
            }
            const first = spec(undefined)
            const draftFirst = draftFromSpec(
                { ...first, columns: [...onFirst.columns, ...first.columns.slice(4)] },
                META,
                CATALOG
            )
            expect(issues(draftFirst)).toEqual([])
        })

        it('offers no level that would trip either refusal, and keeps the level already set', () => {
            const read = draftFromSpec(spec(having('twice')), META, CATALOG)
            const column = (d: BuilderDraft) => d.columns.findIndex(c => c.id === 'amount')
            const unset = {
                ...read,
                columns: withBlankAbove(read.columns, column(read), undefined),
            }
            // A having on the first level, and a percent of a section, both stop at the first group.
            expect([...blankAboveTrips(unset, column(unset))]).toEqual(['byTeam'])
            // A level that trips nothing: the first group, and a report whose readers are gone.
            const noReaders = draftFromSpec(withoutShare(spec(undefined)), META, CATALOG)
            expect([...blankAboveTrips(noReaders, column(noReaders))]).toEqual([])
        })

        it('offers no level a having reads it at, even when another column already trips that having', () => {
            // The having reads Early first (blank above team), then Amount: the group reports
            // Early alone, whichever level Amount is set to.
            const early = {
                id: 'early',
                label: 'Early',
                formula: twice,
                blankAbove: 'byTeam',
            }
            const base = spec(having('amount'))
            const crowded = draftFromSpec(
                {
                    ...base,
                    columns: [
                        ...base.columns.slice(0, 3),
                        early,
                        {
                            id: 'amount',
                            label: 'Amount',
                            path: [{ field: 'amount' }],
                            aggregate: 'sum',
                        },
                    ],
                    groups: [
                        {
                            id: 'byStatus',
                            col: 'status',
                            having: {
                                op: 'and',
                                args: [having('early'), having('amount')],
                            },
                        },
                        { id: 'byTeam', col: 'team' },
                    ],
                    layout: [],
                },
                META,
                CATALOG
            )
            const amount = crowded.columns.findIndex(c => c.id === 'amount')
            expect([...blankAboveTrips(crowded, amount)]).toEqual(['byTeam'])
        })
    })

    // drill.go drillLevels: a drilled column has a figure on each drill level's rows.
    it('refuses a total up to a group below a level the column drills from, and leaves that group out of the menu', () => {
        const drilledFrom = (group: string): ReportSpec => ({
            ...UP_TO_TEAM,
            columns: UP_TO_TEAM.columns.map(c =>
                c.id === 'amount'
                    ? { ...c, drill: { report: 'sales.by_status', levels: { [group]: {} } } }
                    : c
            ),
        })
        const fromStatus = draftFromSpec(drilledFrom('byStatus'), META, CATALOG)
        expect(draftIssues(fromStatus, CATALOG)).toContainEqual({
            path: ['columns', 3, 'blankAbove'],
            message:
                '"Amount" opens a report from the Status rows, where this column is blank: total it up to Status or above',
        })
        expect([...blankAboveTrips(fromStatus, 3)]).toEqual(['byTeam'])
        const fromTeam = draftFromSpec(drilledFrom('byTeam'), META, CATALOG)
        expect(issuePaths(fromTeam)).toEqual([])
        expect([...blankAboveTrips(fromTeam, 3)]).toEqual([])
    })

    it('names the Totals chip: every row, the chosen level, or Choose a group when the level is gone', () => {
        const draft = draftFromSpec(UP_TO_TEAM, META, CATALOG)
        expect(blankAboveLabel(draft, undefined)).toBe('On every row')
        expect(blankAboveLabel(draft, 'byTeam')).toBe('Up to Team')
        const removed = { ...draft, groups: draft.groups.slice(0, 1) }
        expect(blankAboveLabel(removed, 'byTeam')).toBe('Choose a group')
    })
})

describe('a drill and an open row in the builder (D1, D2)', () => {
    const DRILLED: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        params: [
            { id: 'period', type: 'dateRange', label: 'Day', default: { preset: 'thisMonth' } },
        ],
        columns: [
            { id: 'status', label: 'Status', path: [{ field: 'status' }] },
            {
                id: 'amount',
                label: 'Amount',
                path: [{ field: 'amount' }],
                aggregate: 'sum',
                drill: {
                    report: 'sales.by_status',
                    levels: {
                        byStatus: { status: { groupKey: 'byStatus' }, period: { param: 'period' } },
                    },
                },
            },
        ],
        filter: { op: 'between', args: [{ path: [{ field: 'day' }] }, { param: 'period' }] },
        groups: [{ id: 'byStatus', col: 'status', subtotals: true }],
        detail: {
            open: {
                op: 'concat',
                args: [{ value: 'sales/sale/' }, { path: [{ field: 'status' }] }],
            },
        },
    }

    it('saves the drill and the open path as they were read', () => {
        // toEqual, not a JSON text compare: the key order of specFromDraft's columns is not the spec's.
        const draft = draftFromSpec(DRILLED, META, CATALOG)
        expect(specFromDraft(draft, CATALOG)).toEqual(DRILLED)
    })

    it('keeps a label beside the open path', () => {
        const spec: ReportSpec = {
            ...DRILLED,
            detail: { label: { col: 'status' }, open: DRILLED.detail?.open },
        }
        expect(specFromDraft(draftFromSpec(spec, META, CATALOG), CATALOG).detail).toEqual(
            spec.detail
        )
    })

    const ids = (spec: ReportSpec) =>
        specFromDraft(draftFromSpec(spec, META, CATALOG), CATALOG).params?.map(p => p.id)
    const noFilter: ReportSpec = { ...DRILLED, filter: undefined }
    const column = (drill: unknown) =>
        DRILLED.columns.map(c => (c.id === 'amount' ? { ...c, drill } : c)) as ReportSpec['columns']

    it('keeps a param that only a drill value copies', () => {
        expect(ids(noFilter)).toEqual(['period'])
    })

    it('keeps a param that only a drill range, group or formula reads', () => {
        const levels = (value: unknown) => ({ report: 'r', levels: { byStatus: { x: value } } })
        const reads = { param: 'period' }
        for (const value of [
            { range: { from: reads, to: { value: 1 } } },
            { group: { op: 'concat', args: [reads] } },
            { op: 'max', args: [reads] },
        ]) {
            const spec = { ...noFilter, columns: column(levels(value)) }
            expect(ids(spec)).toEqual(['period'])
        }
    })

    it('keeps a param that only a drill pivot cell reads', () => {
        const drill = {
            report: 'r',
            levels: { byStatus: {} },
            pivotCells: { x: { param: 'period' } },
        }
        expect(ids({ ...noFilter, columns: column(drill) })).toEqual(['period'])
    })

    it('keeps a param that only the open path reads', () => {
        const spec: ReportSpec = {
            ...noFilter,
            columns: DRILLED.columns.map(c => ({ ...c, drill: undefined })),
            detail: { open: { op: 'concat', args: [{ param: 'period' }] } },
        }
        expect(ids(spec)).toEqual(['period'])
    })

    it('flags an open path on a pivot report, and only then', () => {
        const draft = draftFromSpec(DRILLED, META, CATALOG)
        const issue = { path: ['detailOpen'], message: 'A pivot report has no detail rows to open' }
        expect(
            draftIssues({ ...draft, pivot: { ...draft.pivot, on: true } }, CATALOG)
        ).toContainEqual(issue)
        expect(draftIssues(draft, CATALOG)).not.toContainEqual(issue)
    })
})

// R1 and R2: a level's "Show a group's rows in its place where…" (inline) and "Show a
// group in muted text where…" (muted) are conditions on the level, as having is.
describe('inline and muted group conditions in the builder', () => {
    const gt = (col: string, value: number): SpecNode => ({
        op: 'gt',
        args: [{ col }, { value }],
    })
    const lt = (col: string, value: number): SpecNode => ({
        op: 'lt',
        args: [{ col }, { value }],
    })
    // Status › team › customer, with no layout: inline on status, muted on team.
    const NESTED: ReportSpec = {
        version: CURRENT_SPEC_VERSION,
        source: SALES_KEY,
        columns: [
            { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
            { id: 'status', label: 'Status', path: [{ field: 'status' }] },
            { id: 'team', label: 'Team', path: [{ link: 'team' }] },
            { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
        ],
        groups: [
            { id: 'byStatus', col: 'status', subtotals: true, inline: lt('amount', 50) },
            { id: 'byTeam', col: 'team', muted: gt('amount', 100) },
            { id: 'byCustomer', col: 'customer' },
        ],
    }
    const at = (draft: BuilderDraft, path: (string | number)[]) =>
        draftIssues(draft, CATALOG).filter(issue => issue.path.join('.') === path.join('.'))
    const withGroup = (draft: BuilderDraft, index: number, part: Partial<GroupLevel>) => ({
        ...draft,
        groups: draft.groups.map((g, i) => (i === index ? { ...g, ...part } : g)),
    })
    type GroupLevel = BuilderDraft['groups'][number]

    it('keeps inline and muted as condition trees through a round trip', () => {
        const draft = draftFromSpec(NESTED, META, CATALOG)
        expect(draft.groups[0]?.inline.items).toEqual([
            expect.objectContaining({
                kind: 'condition',
                subject: 'column',
                col: 'amount',
                op: 'lt',
            }),
        ])
        expect(draft.groups[1]?.muted.items).toEqual([
            expect.objectContaining({
                kind: 'condition',
                subject: 'column',
                col: 'amount',
                op: 'gt',
            }),
        ])
        expect(draft.groups[2]?.inline.items).toEqual([])
        expect(draft.groups[2]?.muted.items).toEqual([])
        expect(builderSchema(CATALOG).safeParse(draft).success).toBe(true)
        expect(draftIssues(draft, CATALOG)).toEqual([])
        expect(specFromDraft(draft, CATALOG)).toEqual(NESTED)
        // Cleared, a level writes neither field.
        const cleared = {
            ...draft,
            groups: draft.groups.map(g => ({ ...g, inline: emptyGroup(), muted: emptyGroup() })),
        }
        const saved = specFromDraft(cleared, CATALOG)
        expect(saved.groups?.[0]).not.toHaveProperty('inline')
        expect(saved.groups?.[1]).not.toHaveProperty('muted')
    })

    it('offers inline on every level but the last, a bucketed one and a layout first group', () => {
        const draft = draftFromSpec(NESTED, META, CATALOG)
        expect([0, 1, 2].map(i => offersInline(draft, i))).toEqual([true, true, false])
        const bucketed = withGroup(draft, 1, { bucket: 'month' })
        expect(offersInline(bucketed, 1)).toBe(false)
        const section = { kind: 'section' as const, id: 'open', title: 'Open', key: 'open' }
        const laidOut = { ...draft, layout: [section] }
        expect([0, 1, 2].map(i => offersInline(laidOut, i))).toEqual([false, true, false])
    })

    it('flags inline where the engine refuses it, with the engine message', () => {
        const draft = draftFromSpec(NESTED, META, CATALOG)
        const onLast = withGroup(draft, 2, { inline: draft.groups[0]?.inline })
        expect(at(onLast, ['groups', 2, 'inline'])).toEqual([
            {
                path: ['groups', 2, 'inline'],
                message: expect.stringMatching(
                    /^the last level has no child rows to show in the group's place$/i
                ),
            },
        ])
        const onBucket = withGroup(withGroup(draft, 1, { bucket: 'month' }), 1, {
            inline: draft.groups[0]?.inline,
        })
        expect(at(onBucket, ['groups', 1, 'inline'])).toEqual([
            {
                path: ['groups', 1, 'inline'],
                message: expect.stringMatching(/^a bucketed level always shows its groups$/i),
            },
        ])
        const section = { kind: 'section' as const, id: 'open', title: 'Open', key: 'open' }
        expect(at({ ...draft, layout: [section] }, ['groups', 0, 'inline'])).toEqual([
            {
                path: ['groups', 0, 'inline'],
                message: expect.stringMatching(/^a layout's sections always show$/i),
            },
        ])
    })

    it('shows inline where it is offered or holds conditions, and muted on every level', () => {
        const draft = draftFromSpec(NESTED, META, CATALOG)
        expect([0, 1, 2].map(i => showsInline(draft, i))).toEqual([true, true, false])
        const onLast = withGroup(draft, 2, { inline: draft.groups[0]?.inline })
        expect(showsInline(onLast, 2)).toBe(true)
        const section = { kind: 'section' as const, id: 'open', title: 'Open', key: 'open' }
        const laidOut = { ...draft, layout: [section] }
        expect(showsInline(laidOut, 0)).toBe(true)
        expect(showsInline(withGroup(laidOut, 0, { inline: emptyGroup() }), 0)).toBe(false)
        expect([0, 1, 2].map(i => showsMuted(draft, i))).toEqual([true, true, true])
        expect([0, 1, 2].map(i => showsMuted(laidOut, i))).toEqual([true, true, true])
    })

    it('names an inline or muted condition the draft can no longer run, at its own path', () => {
        const draft = draftFromSpec(NESTED, META, CATALOG)
        const columns = draft.columns.filter(c => c.id !== 'amount')
        const paths = draftIssues({ ...draft, columns }, CATALOG).map(i => i.path.join('.'))
        expect(paths).toContain('groups.0.inline')
        expect(paths).toContain('groups.1.muted')
        expect(paths).not.toContain('groups.0.having')
        expect(paths).not.toContain('groups.1.having')
    })

    // bind.go blankAboveHavings: amount is blank above team, so a condition on status
    // that reads it reads a blank.
    describe('a column read where it is blank', () => {
        const UP_TO_TEAM = (field: 'inline' | 'muted', onStatus: boolean): ReportSpec => ({
            ...NESTED,
            columns: NESTED.columns.map(c =>
                c.id === 'amount' ? { ...c, blankAbove: 'byTeam' } : c
            ),
            groups: [
                {
                    id: 'byStatus',
                    col: 'status',
                    ...(onStatus ? { [field]: gt('amount', 0) } : {}),
                },
                { id: 'byTeam', col: 'team', ...(onStatus ? {} : { [field]: gt('amount', 0) }) },
                { id: 'byCustomer', col: 'customer' },
            ],
        })

        it('flags an inline or muted that reads it above its level, at its own path', () => {
            for (const field of ['inline', 'muted'] as const) {
                const draft = draftFromSpec(UP_TO_TEAM(field, true), META, CATALOG)
                expect(
                    draftIssues(draft, CATALOG).map(i => `${i.path.join('.')}: ${i.message}`)
                ).toEqual([
                    expect.stringMatching(new RegExp(`^groups\\.0\\.${field}: .*Amount.*Team`)),
                ])
                // On the level itself (team), the same condition reads a figure.
                const own = draftFromSpec(UP_TO_TEAM(field, false), META, CATALOG)
                expect(own.groups[1]?.[field].items).toHaveLength(1)
                expect(draftIssues(own, CATALOG)).toEqual([])
            }
        })

        it('offers no total-up-to level that an inline or muted would read blank', () => {
            for (const field of ['inline', 'muted'] as const) {
                const read = draftFromSpec(UP_TO_TEAM(field, true), META, CATALOG)
                const amount = read.columns.findIndex(c => c.id === 'amount')
                const unset = {
                    ...read,
                    columns: withBlankAbove(read.columns, amount, undefined),
                }
                // A total up to Team or up to Customer both leave Amount blank on
                // the status rows the condition reads (bind.go blankRead(node, gi+1)).
                expect([...blankAboveTrips(unset, amount)]).toEqual(['byTeam', 'byCustomer'])
                const cleared =
                    field === 'inline' ? { inline: emptyGroup() } : { muted: emptyGroup() }
                const none = withGroup(unset, 0, cleared)
                expect([...blankAboveTrips(none, amount)]).toEqual([])
            }
        })
    })
})
