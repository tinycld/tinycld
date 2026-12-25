import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { AGGREGATES, CELL_TONES, PARAM_TYPES } from '@tinycld/core/shared/internal/reports/types'
import { characters, isTrimmed } from './text'

// The form of a report's definition: which parts it has, and the type of each part. `load.ts` reads an unknown value with
// it, and checks then what the parts say about each other and about the sources. The forms of the builder use parts of it.

/** What a definition says when a part of it has no text of its own. */
const oneOf = (name: string, values: readonly string[]) =>
    `${name} is ${values.slice(0, -1).join(', ')} or ${values.at(-1)}`
const choice = <const T extends readonly string[]>(name: string, values: T) =>
    z.enum(values, { error: values.length === 1 ? `${name} is ${values[0]}` : oneOf(name, values) })

export const CURRENT_VERSION = 4
export const BUCKETS = ['day', 'month', 'quarter', 'year', 'fiscalYear'] as const
export type Bucket = (typeof BUCKETS)[number]

export const specHopSchema = z.strictObject({
    link: z.string().optional(),
    field: z.string().optional(),
    mode: choice('mode', ['aggregate', 'nest']).optional(),
    with: choice('with', ['required', 'optional']).optional(),
})
export type SpecHop = z.infer<typeof specHopSchema>

export type SpecNode = {
    op?: string
    args?: SpecNode[]
    scale?: number
    col?: string
    path?: SpecHop[]
    param?: string
    value?: unknown
    /** A computed row's section or earlier row; on percentOfSection, the section it divides by. */
    subtotal?: string
    /**
     * A group whose key is a link: the leaf reads `path` from the linked record, on
     * that group's rows and every row below them.
     */
    record?: string
    link?: SpecHop[]
    where?: SpecNode
    /** The source a lookup reads; its `value` is a formula over that source. */
    source?: string
    /**
     * What a lookup takes from its matching rows' values: 'min' (the default) or
     * 'max' of them, 'sum' adds them, 'count' counts those with a value.
     */
    pick?: 'min' | 'max' | 'sum' | 'count'
    /**
     * Inside a lookup: the report row's value of this to-one path from the report's
     * own source (blank on a row with none, as a bare path is).
     */
    outer?: SpecHop[]
    /** With `param` on a date range: its first ('from') or last ('to') day. */
    bound?: 'from' | 'to'
    /** In a drill value only: the key of a group at or above the drilled level. */
    groupKey?: string
    /** In a drill's pivotCells only: the first or last day of the pivot cell's bucket. */
    pivotBound?: 'from' | 'to'
}

// Input and output are one type, so a form schema built on this one types its values.
export const specNodeSchema: z.ZodType<SpecNode, SpecNode> = z.lazy(() => nodeObjectSchema)

const nodeObjectSchema = z.strictObject(
    {
        op: z.string().optional(),
        args: z.array(specNodeSchema).optional(),
        scale: z.number().int().optional(),
        col: z.string().optional(),
        path: z.array(specHopSchema).optional(),
        param: z.string().optional(),
        value: z.unknown().optional(),
        subtotal: z.string().optional(),
        record: z.string().optional(),
        link: z.array(specHopSchema).optional(),
        where: specNodeSchema.optional(),
        source: z.string().optional(),
        pick: choice('pick', ['min', 'max', 'sum', 'count']).optional(),
        outer: z.array(specHopSchema).optional(),
        bound: choice('bound', ['from', 'to']).optional(),
        groupKey: z.string().optional(),
        pivotBound: choice('pivotBound', ['from', 'to']).optional(),
    },
    { error: 'a formula node is missing' }
)

const optionSchema = z.strictObject({ value: z.string(), label: z.string() })

/**
 * The order of a choice param's option groups: by the group's
 * label, in the order the group's select field declares its options, or by the
 * smallest value of `path` over each group's options. The blank group comes first.
 */
export const groupOrderSchema = z.discriminatedUnion(
    'by',
    [
        z.strictObject({ by: z.literal('label') }),
        z.strictObject({ by: z.literal('declared') }),
        z.strictObject({
            by: z.literal('path'),
            path: z.array(specHopSchema, { error: 'a group order by path names the path' }),
        }),
    ],
    { error: 'a group order is by label, declared or path' }
)
export type GroupOrder = z.infer<typeof groupOrderSchema>
export type GroupOrderBy = GroupOrder['by']

/**
 * A choice param's options read from a source under the reader's list rules: `value`
 * is what the param holds, `label` what the picker shows, or in its place
 * `labelFormula`, a text formula over the source's paths ("1000 Business Checking"),
 * `order` a path whose value orders the options inside a group (blank last; absent or
 * a tie: by label), `group` how it groups them, `groupOrder` the order of the groups
 * (absent: by label), `groupLabel` the text of a whole-group pick (`GROUP_LABEL_TOKEN`
 * stands for the group's label; absent or empty: "All {group}"), `where` which rows
 * count, `natural` the labels in natural order ("A-2" before "A-10"; a text label
 * only; a blank label still first). The server labels and orders the options; the client shows them as sent.
 */
export const optionsFromSchema = z
    .strictObject({
        source: z.string(),
        value: z.array(specHopSchema),
        label: z.array(specHopSchema).optional(),
        labelFormula: specNodeSchema.optional(),
        order: z.array(specHopSchema).optional(),
        group: z.array(specHopSchema).optional(),
        groupOrder: groupOrderSchema.optional(),
        groupLabel: z.string().optional(),
        where: specNodeSchema.optional(),
        natural: z.boolean().optional(),
    })
    .refine(from => (from.label === undefined) !== (from.labelFormula === undefined), {
        message: 'options are labelled by a label path or a labelFormula, not both',
        path: ['label'],
    })

/** Stands for the labels of the picks in a choice param's `header`. */
export const HEADER_LABEL_TOKEN = '{label}'
/** Stands for the group's label in `optionsFrom.groupLabel`. */
export const GROUP_LABEL_TOKEN = '{group}'
/** Stands for the label value in `groups[].opening.label` and a row's `labelTemplate`. */
export const LABEL_VALUE_TOKEN = '{value}'
export type OptionsFrom = z.infer<typeof optionsFromSchema>

export const paramDefSchema = z.strictObject({
    id: z.string(),
    type: choice('the type of a param', PARAM_TYPES),
    label: z.string().optional(),
    default: z.unknown().optional(),
    options: z.array(optionSchema).optional(),
    optionsFrom: optionsFromSchema.optional(),
    multiple: z.boolean().optional(),
    /** A choice's line under the period, `{label}` for the picks' labels joined by ", ". */
    header: z.string().optional(),
})
export type ParamDef = z.infer<typeof paramDefSchema>

/**
 * A drill value: a range from two formulas, a whole
 * group of a choice param's options, a copy of a param of the report, or a
 * formula. A bare `{ param }` is always the copy.
 */
type SpecDrillValue = { range: { from: SpecNode; to: SpecNode } } | { group: SpecNode } | SpecNode

const drillRangeSchema = z.strictObject({
    range: z.strictObject({ from: specNodeSchema, to: specNodeSchema }),
})
const drillGroupSchema = z.strictObject({ group: specNodeSchema })

// Not `z.union`: for a range with a fault, that says that a formula has no part `range`
export const specDrillValueSchema = z
    .custom<SpecDrillValue>()
    .superRefine((value: unknown, ctx) => {
        const isObject = typeof value === 'object' && value !== null
        let form: z.ZodType = specNodeSchema
        if (isObject && 'range' in value) form = drillRangeSchema
        else if (isObject && 'group' in value) form = drillGroupSchema
        for (const issue of form.safeParse(value).error?.issues ?? []) ctx.addIssue({ ...issue })
    })

/** A column's drill: the shipped report it opens and the target's values per group level. */
export const specDrillSchema = z.strictObject({
    report: z.string(),
    levels: z.record(z.string(), z.record(z.string(), specDrillValueSchema)),
    pivotCells: z.record(z.string(), specDrillValueSchema).optional(),
})
export type SpecDrill = z.infer<typeof specDrillSchema>

export const specColumnToneSchema = z.strictObject({
    when: specNodeSchema,
    tone: choice('tone', CELL_TONES),
})
export type SpecColumnTone = z.infer<typeof specColumnToneSchema>

/** The most characters of a column's blank text. */
export const MAX_BLANK_TEXT = 40

/**
 * A column's blank text with no space at either end and at most MAX_BLANK_TEXT
 * characters. The schema of a column adds that it is not empty; the builder's draft keeps '' for "none".
 */
export const blankTextBoundsSchema = z
    .string()
    .refine(isTrimmed, { message: 'a blank text has no space at either end' })
    .refine(text => characters(text) <= MAX_BLANK_TEXT, {
        message: `a blank text has at most ${MAX_BLANK_TEXT} characters`,
    })

export const specColumnSchema = z.strictObject({
    id: z.string(),
    label: z.string().optional(),
    path: z.array(specHopSchema).optional(),
    formula: specNodeSchema.optional(),
    aggregate: choice('aggregate', AGGREGATES).optional(),
    scale: z.number().int().optional(),
    format: z.string().optional(),
    // How group, subtotal and total cells are made: from every base row under them
    // (the default), or the sum of the rows the result shows directly under them.
    total: choice('total', ['recompute', 'rows']).optional(),
    // The field a link column shows each record by; absent: the record's first text field.
    labelField: z.string().optional(),
    // 'blank': the column has no cell on detail rows, so a value read from the group's
    // record shows on the group row only. Such a column whose group cell is not a figure
    // (not a number, money or percent) is group-only (ResultColumn.groupOnly): it shows
    // on the group row and not on the group's subtotal row. Absent: shown on detail rows.
    detail: choice('detail', ['blank']).optional(),
    // A formula shown on group, subtotal and total rows in place of the column's
    // totals; detail rows keep `path` or `formula`.
    rollup: specNodeSchema.optional(),
    // Computed (a group, sort or section key, a {col} read) but never shown: the
    // result leaves the column and its cells out.
    hidden: z.boolean().optional(),
    // A formula over params and values the heading shows in place of the label.
    heading: specNodeSchema.optional(),
    // A group id: the column totals on that group's level and the levels inside it;
    // the outer levels' group and subtotal rows and the Total leave it blank.
    blankAbove: z.string().optional(),
    // The shipped report the column's figures open, filtered to each figure's rows.
    drill: specDrillSchema.optional(),
    // A cell tone: a row whose condition holds has the cell
    // `<id>@tone` with the tone name, and the table draws the cell in that tone.
    tone: specColumnToneSchema.optional(),
    // A formula over params and values worked out once for each run: false leaves the
    // column out of the result as `hidden` does; a sort, filter or drill on it still runs.
    showWhen: specNodeSchema.optional(),
    // A column with no path and no formula: a blank Number cell on each detail row to
    // write in (a count sheet's Counted); no sort key, no total.
    writeIn: z.boolean().optional(),
    // A text column only: a heading or Sort chip sort on it orders by the natural key
    // of the shown text ("A-2" before "A-10"); blanks sort as without it.
    natural: z.boolean().optional(),
    // The text a NULL cell of the column shows: the engine
    // keeps the NULL value, and sorts it as NULL, and sends the text in `<id>@blank`
    // (format.ts cellDisplay shows it). Not empty; see blankTextBoundsSchema.
    blankText: blankTextBoundsSchema
        .refine(text => text !== '', { message: 'a blank text is not empty' })
        .optional(),
})
export type SpecColumn = z.infer<typeof specColumnSchema>

export const specSortKeySchema = z.strictObject({
    col: z.string().optional(),
    formula: specNodeSchema.optional(),
    dir: choice('dir', ['asc', 'desc']).optional(),
})
export type SpecSortKey = z.infer<typeof specSortKeySchema>

export const specGroupSchema = z.strictObject({
    id: z.string(),
    col: z.string(),
    bucket: choice('bucket', BUCKETS).optional(),
    subtotals: z.boolean().optional(),
    label: specNodeSchema.optional(),
    having: specNodeSchema.optional(),
    // Adds the linked records that have no rows, under each parent group.
    fill: z.strictObject({ where: specNodeSchema.optional() }).optional(),
    // Opens the level on a run with no expansion state (the first open).
    open: z.boolean().optional(),
    // A row first under each open group of this level: its label, and the cells
    // it shows, each a formula on the group (absent cells are blank).
    opening: z
        .strictObject({
            label: z.string(),
            // A formula over params and values the label names, where it holds
            // `{value}`; `labelBucket` cuts a day to its month, quarter or year.
            labelValue: specNodeSchema.optional(),
            labelBucket: choice('labelBucket', BUCKETS).optional(),
            cells: z.record(z.string(), specNodeSchema).optional(),
        })
        .optional(),
    // 'skip': a row whose key at this level is blank skips the level and sits under
    // the group above. Absent: a blank key forms a (none) group.
    blank: choice('blank', ['skip']).optional(),
    // Hides a group whose child groups are all hidden, with its subtotal.
    hideEmpty: z.boolean().optional(),
    // A condition on the level, read as having is: a group for which it holds draws
    // no group row and no subtotal, and its child rows stand in its place. Not on
    // the last level, a bucketed level, or a layout's first group.
    inline: specNodeSchema.optional(),
    // A condition on the level, read as having is: a group row for which it holds
    // is drawn in muted text (`muted` on the row).
    muted: specNodeSchema.optional(),
})
export type SpecGroup = z.infer<typeof specGroupSchema>

export const DISPLAY_WIDTHS = ['mobile', 'tablet', 'desktop'] as const
export type DisplayWidth = (typeof DISPLAY_WIDTHS)[number]

/** A number of 1 to 4 digits, with decimals, in ch (the width of "0"), px or % (of the line). */
export const FIT_LENGTH = /^(\d{1,4}(?:\.\d+)?)(ch|px|%)$/
export type FitLength = { value: number; unit: 'ch' | 'px' | '%' }

const isFitUnit = (unit: string | undefined): unit is FitLength['unit'] =>
    unit === 'ch' || unit === 'px' || unit === '%'

export function parseFitLength(s: string): FitLength | null {
    const [, digits, unit] = FIT_LENGTH.exec(s) ?? []
    if (!digits || !isFitUnit(unit)) return null
    return { value: Number(digits), unit }
}

const UNIT_RANGES = { ch: [1, 120], px: [1, 4000], '%': [1, 100] } as const

interface LengthRule {
    name: string
    keywords?: readonly string[]
    units: readonly FitLength['unit'][]
}

function lengthProblem(text: string, { name, keywords = [], units }: LengthRule): string | null {
    if (keywords.includes(text)) return null
    const length = parseFitLength(text)
    if (!length || !units.includes(length.unit)) {
        const forms = [...keywords, `a length in ${listOf(units)}`]
        return `${name} is ${listOf(forms)}`
    }
    const [least, most] = UNIT_RANGES[length.unit]
    if (length.value >= least && length.value <= most) return null
    return `a length in ${length.unit} is ${least} to ${most}`
}

const listOf = (words: readonly string[]) =>
    words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`

const lengthOf = (rule: LengthRule) =>
    z.string().superRefine((text, ctx) => {
        const message = lengthProblem(text, rule)
        if (message) ctx.addIssue({ code: 'custom', message })
    })

const ALL_UNITS = ['ch', 'px', '%'] as const
const rowWidth = lengthOf({ name: 'minWidth', units: ['px'] })

const wholeNumber = (name: string, least: number, most: number) => {
    const error = `${name} is ${least} to ${most}`
    return z.number({ error }).int({ error }).min(least, { error }).max(most, { error })
}

/** The most lines and the most tracks of one arrangement. */
export const MAX_DISPLAY_LINES = 8
export const MAX_DISPLAY_TRACKS = 12

/**
 * A column on `line` (from 1), at `start` (absent: the first free tracks), `span` tracks wide and `lines` lines tall (both
 * 1 when absent). `maxWidth` is the cap of the column in this arrangement only, never under its least width. It limits the
 * tracks of the cell only: not a track that it shares with a cell without a cap, and not a cell alone on its line.
 */
export const displayCellSchema = z.strictObject({
    col: z.string(),
    line: z.number().int(),
    start: z.number().int().optional(),
    span: z.number().int().optional(),
    lines: z.number().int().optional(),
    justify: choice('justify', ['start', 'center', 'end']).optional(),
    maxWidth: lengthOf({ name: 'maxWidth', units: ['px'] }).optional(),
})
export type DisplayCell = z.infer<typeof displayCellSchema>

/** Why a cell does not fit in an arrangement of `tracks` tracks. */
export function cellPlaceProblem(tracks: number, cell: DisplayCell): string | null {
    const { line, start, span = 1, lines = 1 } = cell
    if (line < 1 || line > MAX_DISPLAY_LINES) return `line is 1 to ${MAX_DISPLAY_LINES}`
    if (lines < 1 || lines > MAX_DISPLAY_LINES) return `lines is 1 to ${MAX_DISPLAY_LINES}`
    if (line + lines - 1 > MAX_DISPLAY_LINES) return `a cell ends by line ${MAX_DISPLAY_LINES}`
    if (span < 1 || span > tracks) return `span is 1 to ${tracks}`
    if (start !== undefined && (start < 1 || start + span - 1 > tracks)) {
        return 'the cell does not fit its line'
    }
    return null
}

/**
 * How one column takes its place, after CSS. Each type of column takes each setting: a figure keeps its whole value.
 * `overflowWrap` "anywhere" lets a wrapped column break a word that is wider than its line.
 */
export const columnFitSchema = z
    .strictObject({
        width: lengthOf({ name: 'width', units: ALL_UNITS }).optional(),
        minWidth: lengthOf({
            name: 'minWidth',
            keywords: ['auto', 'min-content', 'max-content'],
            units: ALL_UNITS,
        }).optional(),
        maxWidth: lengthOf({ name: 'maxWidth', keywords: ['none'], units: ALL_UNITS }).optional(),
        whiteSpace: choice('whiteSpace', ['nowrap', 'normal']).optional(),
        lineClamp: wholeNumber('lineClamp', 1, 4).optional(),
        textOverflow: choice('textOverflow', ['ellipsis']).optional(),
        overflowWrap: choice('overflowWrap', ['anywhere']).optional(),
        flexGrow: wholeNumber('flexGrow', 0, 10).optional(),
    })
    .superRefine((fit, ctx) => {
        const least = parseFitLength(fit.minWidth ?? '')
        const most = parseFitLength(fit.maxWidth ?? '')
        if (least && most && least.unit === most.unit && least.value > most.value) {
            ctx.addIssue({
                code: 'custom',
                path: ['minWidth'],
                message: 'minWidth is at most maxWidth',
            })
        }
        if (fit.lineClamp !== undefined && fit.whiteSpace !== 'normal') {
            ctx.addIssue({
                code: 'custom',
                path: ['lineClamp'],
                message: 'lineClamp goes with whiteSpace normal',
            })
        }
        if (fit.overflowWrap === undefined) return
        if (fit.whiteSpace !== 'normal') {
            ctx.addIssue({
                code: 'custom',
                path: ['overflowWrap'],
                message: 'overflowWrap goes with whiteSpace normal',
            })
        } else if (fit.lineClamp === 1) {
            ctx.addIssue({
                code: 'custom',
                path: ['overflowWrap'],
                message: 'overflowWrap needs lineClamp 2 or more',
            })
        }
    })
export type ColumnFit = z.infer<typeof columnFitSchema>

/** The least width of a row at which the report is drawn on one line. */
export const displayOneLineSchema = z.strictObject({ minWidth: rowWidth })
export type DisplayOneLine = z.infer<typeof displayOneLineSchema>

/**
 * The columns on lines of `tracks` equal tracks at one width. A column that it does not list is not shown there.
 * `minWidth` is the least width of a row at which it is used.
 */
export const displayLayoutSchema = z.strictObject({
    width: choice('width', DISPLAY_WIDTHS),
    minWidth: rowWidth.optional(),
    tracks: wholeNumber('tracks', 1, MAX_DISPLAY_TRACKS),
    cells: z.array(displayCellSchema),
})
export type DisplayLayout = z.infer<typeof displayLayoutSchema>

/** The settings that the table reads besides the arrangements. */
export type DisplayFit = { oneLine?: DisplayOneLine; columns?: Record<string, ColumnFit> }

/** `text` holds `{value}` one time. A run writes there the value of a formula of params, values and lookups. */
export const specHeaderLineSchema = z.strictObject({ text: z.string(), value: specNodeSchema })
export type SpecHeaderLine = z.infer<typeof specHeaderLineSchema>

const layoutItemSchema = z.strictObject({
    section: z.string().optional(),
    title: z.string().optional(),
    key: z.unknown().optional(),
    row: z.string().optional(),
    label: z.string().optional(),
    formula: specNodeSchema.optional(),
    // A computed row inside an earlier section: shown before the section's total
    // while it is open, and added to that total.
    within: z.string().optional(),
    // The row's cell per column id, each a formula like `formula`.
    cells: z.record(z.string(), specNodeSchema).optional(),
})

/** The most characters of the text of a run with no rows. */
const MAX_EMPTY_TEXT = 120

export const reportSpecSchema = z.strictObject({
    // One spec version: a spec of another version is unreadable here.
    version: z.literal(CURRENT_VERSION, { error: `version must be ${CURRENT_VERSION}` }),
    source: z.string(),
    params: z.array(paramDefSchema).optional(),
    columns: z.array(specColumnSchema),
    filter: specNodeSchema.optional(),
    sort: z.array(specSortKeySchema).optional(),
    groups: z.array(specGroupSchema).optional(),
    pivot: z
        .strictObject({
            path: z.array(specHopSchema),
            bucket: choice('bucket', BUCKETS).optional(),
            cell: z.string(),
            maxColumns: z.number().int().optional(),
            labelField: z.string().optional(),
            // A dateRange param: every bucket its from..to touches is a column.
            range: z.string().optional(),
            // 'spec': the pivot columns come just before their cell column.
            order: choice('order', ['spec']).optional(),
        })
        .optional(),
    layout: z.array(layoutItemSchema).optional(),
    // A formula on each detail row that labels it (the first column's value without it).
    detail: z
        .strictObject({ label: specNodeSchema.optional(), open: specNodeSchema.optional() })
        .optional(),
    display: z
        .strictObject({
            oneLine: displayOneLineSchema.optional(),
            columns: z.record(z.string(), columnFitSchema).optional(),
            layouts: z.array(displayLayoutSchema).optional(),
        })
        .optional(),
    header: z.array(specHeaderLineSchema).optional(),
    /** The text of a run with no rows, in place of "No rows". */
    emptyText: z
        .string()
        .refine(text => text !== '', { message: 'the empty text is not empty' })
        .refine(isTrimmed, { message: 'the empty text has no space at either end' })
        .refine(text => characters(text) <= MAX_EMPTY_TEXT, {
            message: `the empty text has at most ${MAX_EMPTY_TEXT} characters`,
        })
        .optional(),
    // The run ends in no Total row, and a run over no rows has zero rows.
    noTotal: z.boolean().optional(),
})
export type ReportSpec = z.infer<typeof reportSpecSchema>
