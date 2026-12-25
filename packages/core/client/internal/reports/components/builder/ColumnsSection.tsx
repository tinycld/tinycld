import { SelectInput, TextInput, useWatch } from '@tinycld/core/client/ui/form'
import { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { Switch } from '@tinycld/core/client/ui/switch'
import type { ParamDef, SpecHop } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { Aggregate, Problem, ResultColumn } from '@tinycld/core/shared/internal/reports/types'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useBuilderShortcut } from '../../hooks/useBuilderShortcut'
import type { ReportBuilder } from '../../hooks/useReportBuilder'
import {
    AGGREGATE_LABELS,
    aggregatesFor,
    columnHint,
    defaultAggregate,
    describePath,
    nextColumnId,
    pathLabel,
} from '../../lib/builder/columns'
import {
    type BlankAboveDraft,
    blankAboveChoices,
    blankAboveLabel,
    blankAboveTrips,
    type ColumnDraft,
    type FormulaDraft,
    formulaDraft,
    offersBlankAbove,
    offersDetailBlank,
    showsBlankText,
    showsDetailLabel,
    showsHeading,
    showsHidden,
    withBlankAbove,
} from '../../lib/builder/draft'
import { type ColumnChoice, linkTarget, rowsTotalColumns } from '../../lib/builder/formula-context'
import { isFigureType } from '../../lib/column-measure'
import { BuilderSection } from './BuilderSection'
import { ColumnFitField } from './ColumnFitField'
import { ColumnPicker } from './ColumnPicker'
import { LevelFormula } from './GroupLevelParts'
import { FieldError, IconButton, NEW_FORMULA, RecordLabelField } from './parts'
import { ReportFormula, useColumnChoices } from './report-formula'
import { HopJoins } from './report-formula-paths'

const FORMAT_OPTIONS = [
    { value: '', label: 'Number' },
    { value: 'percent', label: 'Percent' },
]
const FORMULA_AGGREGATES: Aggregate[] = ['sum', 'min', 'max', 'avg']

export function moved<T>(items: readonly T[], from: number, to: number): T[] {
    const next = [...items]
    const [item] = next.splice(from, 1)
    if (item !== undefined) next.splice(to, 0, item)
    return next
}

function offeredAggregates(builder: ReportBuilder, column: ColumnDraft): Aggregate[] {
    // Each row of a percent of a section shows its own share, so it has no total.
    if (column.kind === 'formula') {
        return column.formula.node.op === 'percentOfSection' ? [] : FORMULA_AGGREGATES
    }
    // A write-in column has no total (bind.go writeIn).
    if (column.kind === 'writeIn') return []
    const info = describePath(builder.catalog, builder.base.key, column.path)
    return info ? aggregatesFor(info.field, info.viaToMany) : []
}

function aggregateOptions(builder: ReportBuilder, column: ColumnDraft) {
    const offered = offeredAggregates(builder, column).map(a => ({
        value: a,
        label: AGGREGATE_LABELS[a],
    }))
    return [{ value: '', label: 'None' }, ...offered]
}

function columnSummary(builder: ReportBuilder, column: ColumnDraft): string {
    if (column.kind === 'formula') return 'Formula'
    if (column.kind === 'writeIn') return 'Write-in column'
    const info = describePath(builder.catalog, builder.base.key, column.path)
    if (!info) return 'A field that is no longer offered'
    if (info.mode === 'nest') return `${pathLabel(info)} · child rows`
    return info.mode === 'aggregate' ? `${pathLabel(info)} · total` : pathLabel(info)
}

// A formula column is shown as a number or a percent when it gives a number; a
// formula giving text or a date has no such choice.
function isNumberColumn(
    builder: ReportBuilder,
    column: ColumnDraft,
    numericIds: ReadonlySet<string>
): boolean {
    if (column.kind === 'formula') return numericIds.has(column.id)
    if (column.kind === 'writeIn') return false
    return describePath(builder.catalog, builder.base.key, column.path)?.field.type === 'number'
}

// The columns where run.go checkNatural allows a natural sort: the detail cell is text
// or a select, never a write-in column (a blank number), and a reader can sort the
// column from its heading (viewSortPlans): not a hidden column, and not a child row
// column unless it is the first column of a report with a row label.
function naturalColumns(
    choices: readonly ColumnChoice[],
    columns: readonly ColumnDraft[],
    hasDetailLabel: boolean
): ReadonlySet<string> {
    const writeIns = new Set(columns.filter(c => c.kind === 'writeIn').map(c => c.id))
    const hidden = new Set(columns.filter(c => c.hidden === true).map(c => c.id))
    const firstId = columns[0]?.id
    const isSortable = (c: ColumnChoice) =>
        !hidden.has(c.key) && (!c.isNested || (c.key === firstId && hasDetailLabel))
    const isOffered = (c: ColumnChoice) =>
        (c.type === 'text' || c.type === 'select') && !writeIns.has(c.key) && isSortable(c)
    return new Set(choices.filter(isOffered).map(c => c.key))
}

interface ColumnRowProps {
    builder: ReportBuilder
    columns: ColumnDraft[]
    index: number
    /** The columns whose cells are numbers, amounts or percents. */
    numericIds: ReadonlySet<string>
    /** The columns whose total may add the rows shown (levels.go detailCell). */
    rowsTotalIds: ReadonlySet<string>
    /** The columns that are never cut (numbers, amounts, percents, dates, yes/no). */
    figureIds: ReadonlySet<string>
    /** The text (or select) columns a reader can sort: a natural sort is offered there. */
    naturalIds: ReadonlySet<string>
    /** The run's columns: the drill note names the drilled report's title from them. */
    resultColumns: readonly ResultColumn[]
}

// A drill is set in the spec only (Q10): the builder keeps it as it is and names the
// report its figures open (the run's title for the reader, else the shipped key).
function DrillNote({
    column,
    index,
    resultColumns,
}: {
    column: ColumnDraft
    index: number
    resultColumns: readonly ResultColumn[]
}) {
    if (!column.drill) return null
    const title = resultColumns.find(result => result.id === column.id)?.drill?.title
    return (
        <Text
            testID={`report-builder-column-${index}-drill`}
            className="text-xs text-muted-foreground"
        >
            {`Figures open ${title ?? column.drill.report}`}
        </Text>
    )
}

function ColumnRow({
    builder,
    columns,
    index,
    numericIds,
    rowsTotalIds,
    figureIds,
    naturalIds,
    resultColumns,
}: ColumnRowProps) {
    const source = useWatch({ control: builder.form.control, name: 'source' })
    const column = columns[index]
    if (!column) return null
    const { control } = builder.form
    const testID = `report-builder-column-${index}`
    const last = columns.length - 1
    return (
        <View testID={testID} className="gap-1 rounded-lg border border-border p-2">
            <View className="flex-row items-center">
                <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-muted-foreground">
                    {columnSummary(builder, column)}
                </Text>
                <IconButton
                    label={`Move ${column.label} up`}
                    testID={`${testID}-up`}
                    isVisible={index > 0}
                    icon={ArrowUp}
                    onPress={() => builder.setColumns(moved(columns, index, index - 1))}
                />
                <IconButton
                    label={`Move ${column.label} down`}
                    testID={`${testID}-down`}
                    isVisible={index < last}
                    icon={ArrowDown}
                    onPress={() => builder.setColumns(moved(columns, index, index + 1))}
                />
                <IconButton
                    label={`Remove ${column.label}`}
                    testID={`${testID}-remove`}
                    isVisible={columns.length > 1}
                    icon={Trash2}
                    onPress={() => builder.setColumns(columns.filter((_, i) => i !== index))}
                />
            </View>
            <TextInput
                name={`columns.${index}.label`}
                control={control}
                label="Label"
                testID={`${testID}-label`}
                maxLength={200}
            />
            <ColumnHops builder={builder} columns={columns} index={index} source={source} />
            <SelectInput
                name={`columns.${index}.aggregate`}
                control={control}
                label="Summarize"
                options={aggregateOptions(builder, column)}
                testID={`${testID}-aggregate`}
                onValueChange={builder.validateLists}
            />
            <FormatField builder={builder} column={column} index={index} numericIds={numericIds} />
            <ColumnFitField
                builder={builder}
                columns={columns}
                index={index}
                isFigure={figureIds.has(column.id)}
            />
            <TotalField
                isVisible={rowsTotalIds.has(column.id) || column.total === 'rows'}
                builder={builder}
                index={index}
            />
            <ColumnRollup builder={builder} columns={columns} index={index} />
            <ColumnBlankAbove builder={builder} columns={columns} index={index} />
            <DetailField builder={builder} columns={columns} index={index} />
            <HeadingField builder={builder} columns={columns} index={index} />
            <HiddenField builder={builder} columns={columns} index={index} />
            <NaturalField
                builder={builder}
                columns={columns}
                index={index}
                isOffered={naturalIds.has(column.id)}
            />
            <BlankTextField
                builder={builder}
                columns={columns}
                index={index}
                numericIds={numericIds}
            />
            <LinkLabelField builder={builder} columns={columns} index={index} source={source} />
            <ColumnFormula builder={builder} columns={columns} index={index} />
            <DrillNote column={column} index={index} resultColumns={resultColumns} />
        </View>
    )
}

// A to-many hop turned into child rows has no total per row; one turned into a total
// starts at the field's usual total.
function withPath(
    builder: ReportBuilder,
    source: string,
    column: Extract<ColumnDraft, { kind: 'path' }>,
    path: SpecHop[]
): ColumnDraft {
    const before = describePath(builder.catalog, source, column.path)?.mode
    const info = describePath(builder.catalog, source, path)
    if (!info || info.mode === before) return { ...column, path }
    const aggregate = info.mode === 'aggregate' ? defaultAggregate(info.field, true) : ''
    const total = info.mode === 'nest' ? 'recompute' : column.total
    return { ...column, path, aggregate, scale: null, total }
}

interface ColumnPartProps {
    builder: ReportBuilder
    columns: ColumnDraft[]
    index: number
    source: string
}

// Each link of a path column: rows without it kept or dropped, and its one to-many
// link a total or child rows (no-limits ruling: every path is editable).
function ColumnHops({ builder, columns, index, source }: ColumnPartProps) {
    const column = columns[index]
    if (column?.kind !== 'path' || !column.path.some(hop => hop.link !== undefined)) return null
    const onChange = (path: SpecHop[]) =>
        builder.setColumns(
            columns.map((c, i) =>
                i === index && c.kind === 'path' ? withPath(builder, source, c, path) : c
            )
        )
    return (
        <View className="flex-row flex-wrap items-center gap-1.5">
            <HopJoins
                catalog={builder.catalog}
                baseKey={source}
                hops={column.path}
                onChange={onChange}
                id={`report-builder-column-${index}`}
                where={` in ${column.label}`}
            />
        </View>
    )
}

const TOTAL_OPTIONS = [
    { value: 'recompute', label: 'Recompute from all rows' },
    { value: 'rows', label: 'Add the rows shown' },
]

/**
 * A number or amount column totals all rows, or only the rows the report shows (E2).
 * A running value, a percent or child rows are not added up; a column that became
 * one after "Add the rows shown" keeps the choice in view, so it can be set back.
 */
function TotalField({
    isVisible,
    builder,
    index,
}: {
    isVisible: boolean
    builder: ReportBuilder
    index: number
}) {
    if (!isVisible) return null
    return (
        <SelectInput
            name={`columns.${index}.total`}
            control={builder.form.control}
            label="Total"
            options={TOTAL_OPTIONS}
            testID={`report-builder-column-${index}-total`}
            onValueChange={builder.validateLists}
        />
    )
}

const COLUMN_TOTAL = "The column's total"
const ROLLUP_FORMULA = 'A formula'

/**
 * "On group and total rows show" (F6): the column's total, or a formula worked out
 * on those rows instead. Not with "Add the rows shown" (they cannot go together); a
 * formula set before that choice stays in view, with its refusal, so it can be taken
 * out.
 */
function ColumnRollup({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const column = columns[index]
    if (!column) return null
    const rollup = column.rollup ?? null
    if (column.total === 'rows' && rollup === null) return null
    const testID = `report-builder-column-${index}-rollup`
    const state = builder.form.getFieldState(`columns.${index}.rollup`, builder.form.formState)
    const setRollup = (next: FormulaDraft | null) =>
        builder.setColumns(columns.map((c, i) => (i === index ? { ...c, rollup: next } : c)))
    const items: PickItem[] = [
        {
            id: 'total',
            label: COLUMN_TOTAL,
            isSelected: rollup === null,
            onSelect: () => setRollup(null),
        },
        {
            // Not 'formula': the row's test id would be the editor's (`${testID}-formula`).
            id: 'custom',
            label: ROLLUP_FORMULA,
            isSelected: rollup !== null,
            onSelect: () => {
                if (rollup === null) setRollup(NEW_FORMULA)
            },
        },
    ]
    const shown = rollup === null ? COLUMN_TOTAL : ROLLUP_FORMULA
    return (
        <View className="gap-1">
            <View className="flex-row items-center gap-2">
                <Text className="text-xs text-muted-foreground">On group and total rows show</Text>
                <PickMenu
                    label={shown}
                    purpose={`On group and total rows of ${column.label} show`}
                    items={items}
                    testID={testID}
                />
            </View>
            <FieldError message={state.error?.message} testID={`${testID}-error`} />
            <LevelFormula
                isVisible={rollup !== null}
                builder={builder}
                place={{ kind: 'level' }}
                formula={rollup}
                onChange={setRollup}
                testID={`${testID}-formula`}
            />
        </View>
    )
}

const EVERY_ROW = 'On every row'

// The Totals menu's items: every row, then one "Up to <group>" per level, by index
// (R11), the current choice selected. A level a having or a percent of a section would
// read the column at, blank, is not offered; the id keeps the level's own index.
function blankAboveItems(
    draft: BlankAboveDraft,
    index: number,
    current: string | undefined,
    choose: (group: string | undefined) => void
): PickItem[] {
    const trips = blankAboveTrips(draft, index)
    const levels = blankAboveChoices(draft).flatMap((choice, i): PickItem[] => {
        if (trips.has(choice.id) && current !== choice.id) return []
        return [
            {
                id: `up-${i}`,
                label: choice.label,
                isSelected: current === choice.id,
                onSelect: () => choose(choice.id),
            },
        ]
    })
    const every: PickItem = {
        id: 'every',
        label: EVERY_ROW,
        isSelected: current === undefined,
        onSelect: () => choose(undefined),
    }
    return [every, ...levels]
}

/**
 * "Totals" (G2): the column's total on every row, or only up to a group level, so the
 * outer levels and the Total leave it blank (a figure they would count twice). Offered
 * on a grouped report, never with a formula on group and total rows, Add the rows
 * shown, a pivot's cell column or a column a group groups by; a choice set before
 * that stays in view, with its refusal, so it can be set back.
 */
function ColumnBlankAbove({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const control = builder.form.control
    const groups = useWatch({ control, name: 'groups' })
    const pivot = useWatch({ control, name: 'pivot' })
    const column = columns[index]
    const draft = { groups, columns, pivot }
    if (!column) return null
    if (column.blankAbove === undefined && !offersBlankAbove(draft, index)) return null
    const testID = `report-builder-column-${index}-blank-above`
    const state = builder.form.getFieldState(`columns.${index}.blankAbove`, builder.form.formState)
    const choose = (group: string | undefined) =>
        builder.setColumns(withBlankAbove(columns, index, group))
    const items = blankAboveItems(draft, index, column.blankAbove, choose)
    const shown = blankAboveLabel(draft, column.blankAbove)
    return (
        <View className="gap-1">
            <View className="flex-row items-center gap-2">
                <Text className="text-xs text-muted-foreground">Totals</Text>
                <PickMenu
                    label={shown}
                    purpose={`Totals of ${column.label}`}
                    items={items}
                    testID={testID}
                />
            </View>
            <FieldError message={state.error?.message} testID={`${testID}-error`} />
        </View>
    )
}

const DETAIL_OPTIONS = [
    { value: 'show', label: 'Show' },
    { value: 'blank', label: 'Leave blank' },
]

// The rule of assemble.go groupOnly, for the report author.
const DETAIL_HINT =
    'Left blank, a value that is not a number, amount or percent shows on the group row, not on its subtotal row.'

/**
 * "On opened rows": a column that names its group (a value from the group's record)
 * can be left blank on the group's opened rows. Offered on a grouped report that does
 * not pivot, never on a column that names opened rows or a nest level's child rows
 * (bind.go detailBlank); a column left blank before that keeps the choice in view, so
 * it can be set back. Such a column whose group cell is not a figure (a text, a date)
 * shows on the group row and not on the group's subtotal row (assemble.go groupOnly).
 */
function DetailField({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const control = builder.form.control
    const groups = useWatch({ control, name: 'groups' })
    const detailLabel = useWatch({ control, name: 'detailLabel' })
    const pivot = useWatch({ control, name: 'pivot' })
    const isBlank = columns[index]?.detail === 'blank'
    if (!isBlank && !offersDetailBlank({ groups, columns, detailLabel, pivot }, index)) return null
    return (
        <SelectInput
            name={`columns.${index}.detail`}
            control={control}
            label="On opened rows"
            options={DETAIL_OPTIONS}
            hint={DETAIL_HINT}
            testID={`report-builder-column-${index}-detail`}
            onValueChange={builder.validateLists}
        />
    )
}

// A new heading starts on the report's first day param, the usual case (an as-of
// day); a report with no such param starts on the editor's empty formula.
function newHeading(params: readonly ParamDef[]): FormulaDraft {
    const day = params.find(p => p.type === 'asOf' || p.type === 'date')
    return day ? formulaDraft({ param: day.id }, params) : NEW_FORMULA
}

const HEADING_LABEL = 'Heading: from a parameter'

function HeadingFormula({
    isVisible,
    builder,
    heading,
    onChange,
    testID,
}: {
    isVisible: boolean
    builder: ReportBuilder
    heading: FormulaDraft | null
    onChange: (next: FormulaDraft) => void
    testID: string
}) {
    if (!isVisible || !heading) return null
    return (
        <ReportFormula
            builder={builder}
            place={{ kind: 'heading' }}
            formula={heading}
            onChange={onChange}
            testID={testID}
        />
    )
}

/** "Heading: from a parameter" (G3): not offered on the first column, which labels the rows, unless it holds one. */
function HeadingField({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const params = useWatch({ control: builder.form.control, name: 'params' })
    const column = columns[index]
    if (!column || !showsHeading({ columns }, index)) return null
    const heading = column.heading ?? null
    const testID = `report-builder-column-${index}-heading`
    const setHeading = (next: FormulaDraft | null) =>
        builder.setColumns(columns.map((c, i) => (i === index ? { ...c, heading: next } : c)))
    return (
        <View className="gap-1">
            <View className="flex-row items-center gap-2">
                <Switch
                    value={heading !== null}
                    onValueChange={on => setHeading(on ? newHeading(params) : null)}
                    accessibilityLabel={HEADING_LABEL}
                    testID={testID}
                />
                <Text className="flex-1 text-sm text-foreground">{HEADING_LABEL}</Text>
            </View>
            <HeadingFormula
                isVisible={heading !== null}
                builder={builder}
                heading={heading}
                onChange={setHeading}
                testID={`${testID}-formula`}
            />
        </View>
    )
}

const NATURAL_LABEL = 'Sort numbers in the text by value (A-2 before A-10)'

/**
 * "Sort numbers in the text by value" (spec `natural`): a heading or Sort chip sort
 * on the column orders by the natural key of its text (run.go detailSelect). Offered
 * on a text or select column that a reader can sort from its heading (naturalColumns;
 * run.go checkNatural refuses any other); turned on before the column stopped being
 * one (it became hidden, a child row column, or not text), it stays in view with its
 * refusal, so it can be turned off.
 */
function NaturalField({
    builder,
    columns,
    index,
    isOffered,
}: Omit<ColumnPartProps, 'source'> & { isOffered: boolean }) {
    const column = columns[index]
    const isOn = column?.natural === true
    if (!column || (!isOffered && !isOn)) return null
    const testID = `report-builder-column-${index}-natural`
    const state = builder.form.getFieldState(`columns.${index}.natural`, builder.form.formState)
    const setNatural = (natural: boolean) =>
        builder.setColumns(columns.map((c, i) => (i === index ? { ...c, natural } : c)))
    return (
        <View className="gap-1">
            <View className="flex-row items-center gap-2">
                <Switch
                    value={isOn}
                    onValueChange={setNatural}
                    accessibilityLabel={NATURAL_LABEL}
                    testID={testID}
                />
                <Text className="flex-1 text-sm text-foreground">{NATURAL_LABEL}</Text>
            </View>
            <FieldError message={state.error?.message} testID={`${testID}-error`} />
        </View>
    )
}

const BLANK_TEXT_LABEL = 'Text for a cell with no value'
const BLANK_TEXT_HINT =
    'Shown where the cell has no value (for example no linked record). The cell still sorts last.'

/**
 * "Text for a cell with no value" (spec `blankText`): the text a NULL cell shows
 * (Go blankCell, format.ts cellDisplay). Not offered where blankTextRefusal refuses
 * it (a write-in or hidden column, the pivot's cell column, a figure left blank on
 * detail rows; binder.blankText and checkBlankTexts refuse it there too); set before
 * the column became one, it stays in view with its refusal, so it can be cleared
 * (showsBlankText).
 */
function BlankTextField({
    builder,
    columns,
    index,
    numericIds,
}: Omit<ColumnPartProps, 'source'> & { numericIds: ReadonlySet<string> }) {
    const pivot = useWatch({ control: builder.form.control, name: 'pivot' })
    if (!showsBlankText({ columns, pivot }, index, numericIds)) return null
    return (
        <TextInput
            name={`columns.${index}.blankText`}
            control={builder.form.control}
            label={BLANK_TEXT_LABEL}
            hint={BLANK_TEXT_HINT}
            placeholder="None"
            testID={`report-builder-column-${index}-blank-text`}
        />
    )
}

const HIDDEN_LABEL = 'Use only to group or sort (do not show)'

/**
 * "Use only to group or sort (do not show)" (G7). Turned on where bind refuses it,
 * it stays in view with its refusal, so it can be turned off.
 */
function HiddenField({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const control = builder.form.control
    const display = useWatch({ control, name: 'display' })
    const pivot = useWatch({ control, name: 'pivot' })
    const groups = useWatch({ control, name: 'groups' })
    if (!showsHidden({ columns, display, pivot, groups }, index)) return null
    const testID = `report-builder-column-${index}-hidden`
    const state = builder.form.getFieldState(`columns.${index}.hidden`, builder.form.formState)
    const setHidden = (hidden: boolean) =>
        builder.setColumns(columns.map((c, i) => (i === index ? { ...c, hidden } : c)))
    return (
        <View className="gap-1">
            <View className="flex-row items-center gap-2">
                <Switch
                    value={columns[index]?.hidden === true}
                    onValueChange={setHidden}
                    accessibilityLabel={HIDDEN_LABEL}
                    testID={testID}
                />
                <Text className="flex-1 text-sm text-foreground">{HIDDEN_LABEL}</Text>
            </View>
            <FieldError message={state.error?.message} testID={`${testID}-error`} />
        </View>
    )
}

/** "Show as": the field of a link column's record its cells show (R31, F22). */
function LinkLabelField({ builder, columns, index, source }: ColumnPartProps) {
    const groups = useWatch({ control: builder.form.control, name: 'groups' })
    const column = columns[index]
    if (!column) return null
    const target = linkTarget({ source, columns, groups }, builder.catalog, column)
    const setField = (labelField: string) =>
        builder.setColumns(columns.map((c, i) => (i === index ? { ...c, labelField } : c)))
    return (
        <RecordLabelField
            target={target}
            labelField={column.labelField}
            purpose={`${column.label} shown as`}
            testID={`report-builder-column-${index}-label-field`}
            onChange={setField}
        />
    )
}

function DetailFormula({
    builder,
    formula,
    testID,
}: {
    builder: ReportBuilder
    formula: FormulaDraft | null
    testID: string
}) {
    if (!formula) return null
    return (
        <ReportFormula
            builder={builder}
            place={{ kind: 'detail' }}
            formula={formula}
            onChange={builder.setDetailLabel}
            testID={testID}
        />
    )
}

function DetailLabelError({ message }: { message: string | undefined }) {
    if (!message) return null
    return (
        <Text
            testID="report-builder-detail-label-error"
            role="alert"
            className="text-xs text-danger"
        >
            {message}
        </Text>
    )
}

/**
 * "Row label": opened rows are labelled by the first column, or by a formula (E7). A
 * pivot report has no opened rows (bind.go detail.label); a label set before the
 * pivot stays in view with its refusal, so it can be turned off.
 */
function DetailLabelCard({ builder }: { builder: ReportBuilder }) {
    const control = builder.form.control
    const label = useWatch({ control, name: 'detailLabel' })
    const pivot = useWatch({ control, name: 'pivot' })
    if (!showsDetailLabel({ pivot, detailLabel: label })) return null
    const error = builder.form.getFieldState('detailLabel', builder.form.formState).error
    const testID = 'report-builder-detail-label'
    return (
        <View testID={`${testID}-card`} className="gap-1.5 rounded-lg border border-border p-2">
            <DetailLabelError message={error?.message} />
            <View className="flex-row items-center gap-2">
                <Switch
                    value={label !== null}
                    onValueChange={on => builder.setDetailLabel(on ? NEW_FORMULA : null)}
                    accessibilityLabel="Label opened rows with a formula"
                    testID={`${testID}-on`}
                />
                <Text className="flex-1 text-sm text-foreground">
                    Label opened rows with a formula
                </Text>
            </View>
            <DetailFormula builder={builder} formula={label} testID={testID} />
        </View>
    )
}

function FormatField({
    builder,
    column,
    index,
    numericIds,
}: {
    builder: ReportBuilder
    column: ColumnDraft
    index: number
    numericIds: ReadonlySet<string>
}) {
    if (!isNumberColumn(builder, column, numericIds)) return null
    return (
        <SelectInput
            name={`columns.${index}.format`}
            control={builder.form.control}
            label="Show as"
            options={FORMAT_OPTIONS}
            testID={`report-builder-column-${index}-format`}
            onValueChange={builder.validateLists}
        />
    )
}

// The report formula editor (OQ2): every operator the engine has, its parts
// picked from menus, reading the other columns, fields, group records and params.
function ColumnFormula({ builder, columns, index }: Omit<ColumnPartProps, 'source'>) {
    const column = columns[index]
    if (column?.kind !== 'formula') return null
    const setFormula = (formula: FormulaDraft) =>
        builder.setColumns(
            columns.map((c, i) => (i === index && c.kind === 'formula' ? { ...c, formula } : c))
        )
    const testID = `report-builder-column-${index}-formula`
    const state = builder.form.getFieldState(`columns.${index}.formula`, builder.form.formState)
    return (
        <>
            <ReportFormula
                builder={builder}
                place={{ kind: 'column', selfKey: column.id }}
                formula={column.formula}
                onChange={setFormula}
                testID={testID}
            />
            <FieldError message={state.error?.message} testID={`${testID}-error`} />
        </>
    )
}

export function ColumnsSection({
    builder,
    problems,
    resultColumns,
}: {
    builder: ReportBuilder
    problems: Problem[]
    resultColumns: readonly ResultColumn[]
}) {
    const columns = useWatch({ control: builder.form.control, name: 'columns' })
    const choices = useColumnChoices(builder)
    const numericIds = new Set(choices.filter(choice => choice.isNumeric).map(choice => choice.key))
    const figureIds = new Set(
        choices.filter(choice => isFigureType(choice.type)).map(choice => choice.key)
    )
    const rowsTotalIds = rowsTotalColumns(choices, columns)
    const detailLabel = useWatch({ control: builder.form.control, name: 'detailLabel' })
    const naturalIds = naturalColumns(choices, columns, detailLabel !== null)
    const addColumnShortcut = useBuilderShortcut('c')
    const addFormulaShortcut = useBuilderShortcut('f')
    const onPick = (path: SpecHop[]) => {
        const info = describePath(builder.catalog, builder.base.key, path)
        if (!info) return
        const column: ColumnDraft = {
            kind: 'path',
            id: nextColumnId(
                columns.map(c => c.id),
                columnHint(path)
            ),
            label: pathLabel(info),
            path,
            aggregate: info.mode === 'aggregate' ? defaultAggregate(info.field, true) : '',
            scale: null,
            format: '',
            total: 'recompute',
            explicitTotal: false,
            labelField: '',
            detail: 'show',
        }
        builder.setColumns([...columns, column])
    }
    const onAddFormula = () =>
        builder.setColumns([
            ...columns,
            {
                kind: 'formula',
                id: nextColumnId(
                    columns.map(c => c.id),
                    'formula'
                ),
                label: 'Formula',
                formula: NEW_FORMULA,
                aggregate: '',
                scale: null,
                format: '',
                total: 'recompute',
                explicitTotal: false,
                labelField: '',
                detail: 'show',
            },
        ])
    const rows = columns.map((column, index) => (
        <ColumnRow
            key={column.id}
            builder={builder}
            columns={columns}
            index={index}
            numericIds={numericIds}
            rowsTotalIds={rowsTotalIds}
            figureIds={figureIds}
            naturalIds={naturalIds}
            resultColumns={resultColumns}
        />
    ))
    return (
        <BuilderSection
            title="Columns"
            section="columns"
            problems={problems}
            reveal={builder.reveal}
            isOpenAtStart
        >
            {rows}
            <View className="flex-row flex-wrap gap-2">
                <ColumnPicker
                    catalog={builder.catalog}
                    baseKey={builder.base.key}
                    onPick={onPick}
                    label="Add column"
                    testID="report-builder-add-column"
                    allowLinkEnd
                    shortcut={addColumnShortcut}
                />
                <ShortcutButton
                    testID="report-builder-add-formula"
                    label="Add formula"
                    shortcut={addFormulaShortcut}
                    variant="outline"
                    size="sm"
                    onPress={onAddFormula}
                />
            </View>
            <DetailLabelCard builder={builder} />
        </BuilderSection>
    )
}
