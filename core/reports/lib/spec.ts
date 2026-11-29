import { z } from '@tinycld/core/ui/form'
import { AGGREGATES, CELL_TONES, PARAM_TYPES, type Problem, type RunResult } from './types'

// The report spec as core/server/reports/spec.go reads it. A stored spec was
// decoded strictly and saved as the engine re-encodes it, so this schema is strict
// too. Null parts read as absent: a hand-written or shipped spec may say
// "layout": null.

export const CURRENT_SPEC_VERSION = 4
export const BUCKETS = ['day', 'month', 'quarter', 'year', 'fiscalYear'] as const
export type Bucket = (typeof BUCKETS)[number]

export const specHopSchema = z.strictObject({
    link: z.string().optional(),
    field: z.string().optional(),
    mode: z.enum(['aggregate', 'nest']).optional(),
    with: z.enum(['required', 'optional']).optional(),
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
export const specNodeSchema: z.ZodType<SpecNode, SpecNode> = z.lazy(() =>
    z.strictObject({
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
        pick: z.enum(['min', 'max', 'sum', 'count']).optional(),
        outer: z.array(specHopSchema).optional(),
        bound: z.enum(['from', 'to']).optional(),
        groupKey: z.string().optional(),
        pivotBound: z.enum(['from', 'to']).optional(),
    })
)

const optionSchema = z.strictObject({ value: z.string(), label: z.string() })

/**
 * The order of a choice param's option groups (spec.go GroupOrder): by the group's
 * label, in the order the group's select field declares its options, or by the
 * smallest value of `path` over each group's options. The blank group comes first.
 */
export const groupOrderSchema = z.union([
    z.strictObject({ by: z.literal('label') }),
    z.strictObject({ by: z.literal('declared') }),
    z.strictObject({ by: z.literal('path'), path: z.array(specHopSchema) }),
])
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
        message: 'options are labelled by a label path or a labelFormula: one of the two',
        path: ['label'],
    })

/** Stands for the group's label in `optionsFrom.groupLabel` (spec.go GroupLabelToken). */
export const GROUP_LABEL_TOKEN = '{group}'
/** Stands for the label value in `groups[].opening.label` and a row's `labelTemplate` (spec.go LabelValueToken). */
export const LABEL_VALUE_TOKEN = '{value}'
export type OptionsFrom = z.infer<typeof optionsFromSchema>

export const paramDefSchema = z.strictObject({
    id: z.string(),
    type: z.enum(PARAM_TYPES),
    label: z.string().optional(),
    default: z.unknown().optional(),
    options: z.array(optionSchema).optional(),
    optionsFrom: optionsFromSchema.optional(),
    multiple: z.boolean().optional(),
    /** A choice's line under the period, `{label}` for the picks' labels joined by ", " (N1). */
    header: z.string().optional(),
})
export type ParamDef = z.infer<typeof paramDefSchema>

/**
 * A drill value (spec.go DrillValue, R1): a range from two formulas, a whole
 * group of a choice param's options, a copy of a param of the report, or a
 * formula. A bare `{ param }` is always the copy, as the engine reads it.
 */
export const specDrillValueSchema = z.union([
    z.strictObject({ range: z.strictObject({ from: specNodeSchema, to: specNodeSchema }) }),
    z.strictObject({ group: specNodeSchema }),
    z.strictObject({ param: z.string() }),
    specNodeSchema,
])

/** A column's drill: the shipped report it opens and the target's values per group level. */
export const specDrillSchema = z.strictObject({
    report: z.string(),
    levels: z.record(z.string(), z.record(z.string(), specDrillValueSchema)),
    pivotCells: z.record(z.string(), specDrillValueSchema).optional(),
})
export type SpecDrill = z.infer<typeof specDrillSchema>

export const specColumnToneSchema = z.strictObject({
    when: specNodeSchema,
    tone: z.enum(CELL_TONES),
})
export type SpecColumnTone = z.infer<typeof specColumnToneSchema>

/** The most characters (code points) of a column's blank text: Go `maxBlankTextLen`. */
export const MAX_BLANK_TEXT = 40

/**
 * A column's blank text with no space at either end and at most MAX_BLANK_TEXT code
 * points, as Go binder.blankText (server/reports/spec.go) checks it. The spec's schema
 * adds that it is not empty; the builder's draft keeps '' for "none".
 */
export const blankTextBoundsSchema = z
    .string()
    .refine(text => text.trim() === text, {
        message: 'A blank text has no space at its start or end',
    })
    .refine(text => [...text].length <= MAX_BLANK_TEXT, {
        message: `A blank text has at most ${MAX_BLANK_TEXT} characters`,
    })

export const specColumnSchema = z.strictObject({
    id: z.string(),
    label: z.string().optional(),
    path: z.array(specHopSchema).optional(),
    formula: specNodeSchema.optional(),
    aggregate: z.enum(AGGREGATES).optional(),
    scale: z.number().int().optional(),
    format: z.string().optional(),
    // How group, subtotal and total cells are made: from every base row under them
    // (the default), or the sum of the rows the result shows directly under them.
    total: z.enum(['recompute', 'rows']).optional(),
    // The field a link column shows each record by; absent: the record's first text field.
    labelField: z.string().optional(),
    // 'blank': the column has no cell on detail rows, so a value read from the group's
    // record shows on the group row only. Such a column whose group cell is not a figure
    // (not a number, money or percent) is group-only (ResultColumn.groupOnly): it shows
    // on the group row and not on the group's subtotal row. Absent: shown on detail rows.
    detail: z.literal('blank').optional(),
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
    // A cell tone (spec.go ColumnTone): a row whose condition holds has the cell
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
    // The text a NULL cell of the column shows (spec.go Column.BlankText): the engine
    // keeps the NULL value, and sorts it as NULL, and sends the text in `<id>@blank`
    // (format.ts cellDisplay shows it). Not empty; see blankTextBoundsSchema.
    blankText: blankTextBoundsSchema.pipe(z.string().min(1)).optional(),
})
export type SpecColumn = z.infer<typeof specColumnSchema>

export const specSortKeySchema = z.strictObject({
    col: z.string().optional(),
    formula: specNodeSchema.optional(),
    dir: z.enum(['asc', 'desc']).optional(),
})
export type SpecSortKey = z.infer<typeof specSortKeySchema>

export const specGroupSchema = z.strictObject({
    id: z.string(),
    col: z.string(),
    bucket: z.enum(BUCKETS).optional(),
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
            label: z.string().min(1).max(200),
            // A formula over params and values the label names, where it holds
            // `{value}`; `labelBucket` cuts a day to its month, quarter or year.
            labelValue: specNodeSchema.optional(),
            labelBucket: z.enum(BUCKETS).optional(),
            cells: z.record(z.string(), specNodeSchema).optional(),
        })
        .optional(),
    // 'skip': a row whose key at this level is blank skips the level and sits under
    // the group above. Absent: a blank key forms a (none) group.
    blank: z.literal('skip').optional(),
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

// A column fit length (core/server/reports/fit.go fitLength): a number of 1 to 4
// digits, with decimals, in ch (the width of "0"), px or % (of the line).
export const FIT_LENGTH = /^(\d{1,4}(?:\.\d+)?)(ch|px|%)$/
const PX_LENGTH = /^\d{1,4}(?:\.\d+)?px$/
export type FitLength = { value: number; unit: 'ch' | 'px' | '%' }

const isFitUnit = (unit: string | undefined): unit is FitLength['unit'] =>
    unit === 'ch' || unit === 'px' || unit === '%'

export function parseFitLength(s: string): FitLength | null {
    const [, digits, unit] = FIT_LENGTH.exec(s) ?? []
    if (!digits || !isFitUnit(unit)) return null
    return { value: Number(digits), unit }
}

const fitLength = z.string().regex(FIT_LENGTH)
const pxLength = z.string().regex(PX_LENGTH)

// A column on `line` (from 1), at `start` (absent: the first free tracks), `span`
// tracks wide and `lines` lines tall (both 1 when absent). `maxWidth` (px, the
// text room as a column fit length) caps the column in this arrangement only
// (table-lines.ts cappedMeasures), never under its least width. The cap limits
// the tracks of the cell only (table-lines.ts extentOf): not tracks it shares with
// an uncapped cell, not a cell alone on its line, and not the first part of a line
// whose other parts are all capped (a row is always filled); a column with a %
// width keeps its share. 1 to 4000 px, as fit.go fitUnitRange.
const cellMaxWidth = pxLength.refine(s => {
    const px = parseFitLength(s)?.value ?? 0
    return px >= 1 && px <= 4000
}, 'a length in px is 1 to 4000')
export const displayCellSchema = z.strictObject({
    col: z.string(),
    line: z.number().int(),
    start: z.number().int().optional(),
    span: z.number().int().optional(),
    lines: z.number().int().optional(),
    justify: z.enum(['start', 'center', 'end']).optional(),
    maxWidth: cellMaxWidth.optional(),
})
export type DisplayCell = z.infer<typeof displayCellSchema>

// One column's fit, after CSS (design §3.2). Every column type takes every setting:
// a figure keeps its whole value (column-measure.ts wholeMeasure holds width and
// maxWidth at it, and a wrap does nothing on it). overflowWrap "anywhere" lets
// a wrapping column break a word wider than its line (fit.go columnFit: only with
// whiteSpace normal, and not with lineClamp 1, a line that never breaks a word). The
// issues are filed on the fit itself, where the builder reads a column's fit error.
export const columnFitSchema = z
    .strictObject({
        width: fitLength.optional(),
        minWidth: z.union([z.enum(['auto', 'min-content', 'max-content']), fitLength]).optional(),
        maxWidth: z.union([z.literal('none'), fitLength]).optional(),
        whiteSpace: z.enum(['nowrap', 'normal']).optional(),
        lineClamp: z.number().int().min(1).max(4).optional(),
        textOverflow: z.literal('ellipsis').optional(),
        overflowWrap: z.enum(['anywhere']).optional(),
        flexGrow: z.number().int().min(0).max(10).optional(),
    })
    .superRefine((fit, ctx) => {
        if (fit.overflowWrap === undefined) return
        if (fit.whiteSpace !== 'normal') {
            ctx.addIssue({ code: 'custom', message: 'overflowWrap goes with whiteSpace normal' })
        } else if (fit.lineClamp === 1) {
            ctx.addIssue({ code: 'custom', message: 'overflowWrap needs lineClamp 2 or more' })
        }
    })
export type ColumnFit = z.infer<typeof columnFitSchema>

// The least row width at which the report is drawn on one line.
export const displayOneLineSchema = z.strictObject({ minWidth: pxLength })
export type DisplayOneLine = z.infer<typeof displayOneLineSchema>

// The columns placed on lines of `tracks` equal tracks at one width; a column it
// does not list is not shown there. `minWidth`: the least row width it is used at.
export const displayLayoutSchema = z.strictObject({
    width: z.enum(DISPLAY_WIDTHS),
    minWidth: pxLength.optional(),
    tracks: z.number().int(),
    cells: z.array(displayCellSchema),
})
export type DisplayLayout = z.infer<typeof displayLayoutSchema>

/** The fit settings the table reads besides the arrangements. */
export type DisplayFit = { oneLine?: DisplayOneLine; columns?: Record<string, ColumnFit> }

/**
 * A line the document header prints under the param lines (spec.go HeaderLine, E2):
 * `text` holds `{value}` once, and the run writes there the value a formula of
 * params, values and lookups reads.
 */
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

export const reportSpecSchema = z.strictObject({
    // One spec version: a spec of another version is unreadable here.
    version: z.literal(CURRENT_SPEC_VERSION),
    source: z.string().min(1),
    params: z.array(paramDefSchema).nullish(),
    columns: z.array(specColumnSchema),
    filter: specNodeSchema.nullish(),
    sort: z.array(specSortKeySchema).nullish(),
    groups: z.array(specGroupSchema).nullish(),
    pivot: z
        .strictObject({
            path: z.array(specHopSchema),
            bucket: z.enum(BUCKETS).optional(),
            cell: z.string(),
            maxColumns: z.number().int().optional(),
            labelField: z.string().optional(),
            // A dateRange param: every bucket its from..to touches is a column.
            range: z.string().min(1).optional(),
            // 'spec': the pivot columns come just before their cell column.
            order: z.literal('spec').optional(),
        })
        .nullish(),
    layout: z.array(layoutItemSchema).nullish(),
    // A formula on each detail row that labels it (the first column's value without it).
    detail: z
        .strictObject({ label: specNodeSchema.optional(), open: specNodeSchema.optional() })
        .nullish(),
    display: z
        .strictObject({
            oneLine: displayOneLineSchema.optional(),
            columns: z.record(z.string(), columnFitSchema).optional(),
            layouts: z.array(displayLayoutSchema).optional(),
        })
        .nullish(),
    header: z.array(specHeaderLineSchema).nullish(),
    // The report's own text for a run with no rows, in place of "No rows": 1 to
    // 120 code points, no space at either end. Go `emptyText` and
    // `maxEmptyTextLen` (server/reports/spec.go) have the same rule.
    emptyText: z
        .string()
        .min(1)
        .refine(text => text.trim() === text)
        .refine(text => [...text].length <= 120)
        .optional(),
    // The run ends in no Total row, and a run over no rows has zero rows (Go
    // `Spec.NoTotal`, server/reports/spec.go; assemble.go leaves the row out).
    noTotal: z.boolean().optional(),
})
export type ReportSpec = z.infer<typeof reportSpecSchema>

export function parseSpec(value: unknown): ReportSpec | null {
    const parsed = reportSpecSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/**
 * One line printed under the period: the id of the choice param it names (N1), or
 * `header-<i>` for the i-th line of the spec's `header` (E2).
 */
export interface HeaderLine {
    id: string
    text: string
}

/**
 * The run's header lines with their ids: the server gives line i for the i-th choice
 * param with a `header` (params.go headerLines), then one line for each line of the
 * spec's `header` (header.go). '' is a param that is unset or has no pick the reader
 * may list, or a blank value; it prints no line, and the lines after it keep their ids.
 */
export function headerLinesOf(
    spec: { params?: readonly ParamDef[] | null; header?: readonly SpecHeaderLine[] | null },
    result: Pick<RunResult, 'headerLines'>
): HeaderLine[] {
    const headed = (spec.params ?? []).filter(param => param.type === 'choice' && param.header)
    const paramLines = headed.map((param, i) => ({
        id: param.id,
        text: result.headerLines[i] ?? '',
    }))
    const specLines = (spec.header ?? []).map((_, i) => ({
        id: `header-${i}`,
        text: result.headerLines[headed.length + i] ?? '',
    }))
    return [...paramLines, ...specLines].filter(line => line.text !== '')
}

/** The fit settings of a spec's display that the table reads besides its arrangements. */
export function displayFitOf(spec: Pick<ReportSpec, 'display'> | null | undefined): DisplayFit {
    const display = spec?.display
    return {
        ...(display?.oneLine ? { oneLine: display.oneLine } : {}),
        ...(display?.columns ? { columns: display.columns } : {}),
    }
}

// reports.broken: why a saved report cannot run (core/server/reports/broken.go).
export const brokenSchema = z.object({
    status: z.number(),
    problems: z.record(z.string(), z.object({ code: z.string(), message: z.string() })),
    more: z.number().optional(),
})
export type BrokenMark = z.infer<typeof brokenSchema>

export function parseBroken(value: unknown): BrokenMark | null {
    const parsed = brokenSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/** A stored spec this app cannot read (a newer spec version) cannot run here. */
export const UNREADABLE_SPEC: BrokenMark = {
    status: 400,
    problems: {
        spec: {
            code: 'unreadable',
            message: 'This report was saved by a newer version of the app.',
        },
    },
}

// The server refuses to copy a report that cannot run, so a copy is offered only for a
// report with no broken mark and a spec this app can read.
export function canCopyReport(report: { spec: unknown; broken: unknown }): boolean {
    return parseBroken(report.broken) === null && parseSpec(report.spec) !== null
}

export function brokenProblems(mark: BrokenMark): Problem[] {
    return Object.entries(mark.problems)
        .map(([path, problem]) => ({ path, code: problem.code, message: problem.message }))
        .sort((a, b) => a.path.localeCompare(b.path))
}
