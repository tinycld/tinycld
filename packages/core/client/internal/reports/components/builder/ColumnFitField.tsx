import { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'
import type { ColumnFit } from '@tinycld/core/shared/internal/reports/definition/schema'
import { X } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useBuilderError } from '../../hooks/useBuilderError'
import type { ReportBuilder } from '../../hooks/useReportBuilder'
import { type ColumnDraft, columnWithFit } from '../../lib/builder/draft'
import { defaultFlexGrow } from '../../lib/column-measure'
import { FieldError, IconButton } from './parts'

// Design §3.6: a text column sets its narrowest width, whether long text wraps (and,
// while it wraps, whether it breaks long words) and its share of extra room. A figure
// is never cut and never wraps, so it sets its narrowest width (which only widens it:
// column-measure.ts wholeMeasure) and its extra room. Width, widest and % settings
// are kept as read (CLI or API) and not offered here.

const NARROWEST: { id: string; label: string; minWidth?: string }[] = [
    { id: 'auto', label: 'Automatic' },
    { id: 'whole', label: 'Whole value', minWidth: 'max-content' },
    { id: '6', label: '6 letters', minWidth: '6ch' },
    { id: '8', label: '8 letters', minWidth: '8ch' },
    { id: '12', label: '12 letters', minWidth: '12ch' },
    { id: '16', label: '16 letters', minWidth: '16ch' },
    { id: '24', label: '24 letters', minWidth: '24ch' },
]
const LONG_TEXT: { id: string; label: string; lines?: number }[] = [
    { id: 'one', label: 'One line, ends in …' },
    { id: '2', label: 'Wrap to 2 lines', lines: 2 },
    { id: '3', label: 'Wrap to 3 lines', lines: 3 },
]
// A wrapping column keeps its words whole by default; "Break long words" sets
// overflowWrap "anywhere", so a word wider than its line breaks and no longer
// holds the column at its width.
const LONG_WORDS: { id: string; label: string; overflowWrap?: 'anywhere' }[] = [
    { id: 'whole', label: 'Keep words whole' },
    { id: 'break', label: 'Break long words', overflowWrap: 'anywhere' },
]
// "Normal" is the default of text and the label column; other figures default to "None".
const EXTRA_ROOM = [
    { id: '0', label: 'None', grow: 0 },
    { id: '1', label: 'Normal', grow: 1 },
    { id: '2', label: 'Double', grow: 2 },
    { id: '3', label: 'Triple', grow: 3 },
]

function useColumnFit(
    builder: ReportBuilder,
    columns: ColumnDraft[],
    index: number,
    isFigure: boolean
) {
    const column = columns[index]
    const error = useBuilderError(builder, `columns.${index}.fit`)
    const fit = column?.fit ?? {}
    const setFit = (next: ColumnFit) =>
        builder.setColumns(columns.map((c, i) => (i === index ? columnWithFit(c, next) : c)))
    const lines = fit.whiteSpace === 'normal' ? (fit.lineClamp ?? 2) : undefined
    // The label column is the spec's first column (column-measure.ts measureColumns).
    const defaultGrow = defaultFlexGrow({ isLabel: index === 0, isFigure })
    const grow = fit.flexGrow ?? defaultGrow
    const narrowest: PickItem[] = NARROWEST.map(item => ({
        id: item.id,
        label: item.label,
        isSelected: item.minWidth === fit.minWidth,
        onSelect: () => setFit({ ...fit, minWidth: item.minWidth }),
    }))
    // One line drops the word setting: it goes only with a wrap (fit.go columnFit).
    const longText: PickItem[] = LONG_TEXT.map(item => ({
        id: item.id,
        label: item.label,
        isSelected: item.lines === lines,
        onSelect: () =>
            setFit({
                ...fit,
                whiteSpace: item.lines ? 'normal' : undefined,
                lineClamp: item.lines,
                overflowWrap: item.lines ? fit.overflowWrap : undefined,
            }),
    }))
    const longWords: PickItem[] = LONG_WORDS.map(item => ({
        id: item.id,
        label: item.label,
        isSelected: item.overflowWrap === fit.overflowWrap,
        onSelect: () => setFit({ ...fit, overflowWrap: item.overflowWrap }),
    }))
    // The column's default share is not written.
    const extraRoom: PickItem[] = EXTRA_ROOM.map(item => ({
        id: item.id,
        label: item.label,
        isSelected: item.grow === grow,
        onSelect: () =>
            setFit({ ...fit, flexGrow: item.grow === defaultGrow ? undefined : item.grow }),
    }))
    return {
        column,
        narrowest,
        longText,
        longWords,
        isWrapping: lines !== undefined && lines > 1,
        extraRoom,
        narrowestLabel:
            NARROWEST.find(item => item.minWidth === fit.minWidth)?.label ?? fit.minWidth ?? '',
        longTextLabel: LONG_TEXT.find(item => item.lines === lines)?.label ?? '',
        longWordsLabel:
            LONG_WORDS.find(item => item.overflowWrap === fit.overflowWrap)?.label ?? '',
        extraRoomLabel: EXTRA_ROOM.find(item => item.grow === grow)?.label ?? String(grow),
        hasFit: column?.fit !== undefined,
        error,
        onClear: () => setFit({}),
    }
}

interface ColumnFitFieldProps {
    builder: ReportBuilder
    columns: ColumnDraft[]
    index: number
    /** The column shows numbers, amounts, percents, dates or yes/no values: never cut, never wrapped. */
    isFigure: boolean
}

export function ColumnFitField({ builder, columns, index, isFigure }: ColumnFitFieldProps) {
    const fit = useColumnFit(builder, columns, index, isFigure)
    if (!fit.column) return null
    const testID = `report-builder-column-${index}-fit`
    const name = fit.column.label
    return (
        <View className="gap-1">
            <View className="flex-row flex-wrap items-center gap-2">
                <PickMenu
                    label={`Narrowest: ${fit.narrowestLabel}`}
                    purpose={`${name} narrowest width`}
                    items={fit.narrowest}
                    testID={`${testID}-min`}
                />
                <WrapMenus isVisible={!isFigure} fit={fit} name={name} testID={testID} />
                <NeverCut isVisible={isFigure} testID={testID} />
                <PickMenu
                    label={`Extra room: ${fit.extraRoomLabel}`}
                    purpose={`${name} extra room`}
                    items={fit.extraRoom}
                    testID={`${testID}-grow`}
                />
                <IconButton
                    label={`Clear ${name} fit`}
                    testID={`${testID}-clear`}
                    isVisible={fit.hasFit && fit.error !== undefined}
                    icon={X}
                    onPress={fit.onClear}
                />
            </View>
            <FieldError message={fit.error} testID={`${testID}-problem`} />
        </View>
    )
}

type ColumnFitState = ReturnType<typeof useColumnFit>

// A wrap setting does nothing on a figure (ReportRow never wraps one), so only a
// text column offers it.
function WrapMenus({
    isVisible,
    fit,
    name,
    testID,
}: {
    isVisible: boolean
    fit: ColumnFitState
    name: string
    testID: string
}) {
    if (!isVisible) return null
    return (
        <>
            <PickMenu
                label={`Long text: ${fit.longTextLabel}`}
                purpose={`${name} long text`}
                items={fit.longText}
                testID={`${testID}-wrap`}
            />
            <LongWordsMenu isVisible={fit.isWrapping} fit={fit} name={name} testID={testID} />
        </>
    )
}

function LongWordsMenu({
    isVisible,
    fit,
    name,
    testID,
}: {
    isVisible: boolean
    fit: ColumnFitState
    name: string
    testID: string
}) {
    if (!isVisible) return null
    return (
        <PickMenu
            label={`Long words: ${fit.longWordsLabel}`}
            purpose={`${name} long words`}
            items={fit.longWords}
            testID={`${testID}-words`}
        />
    )
}

function NeverCut({ isVisible, testID }: { isVisible: boolean; testID: string }) {
    if (!isVisible) return null
    return (
        <Text testID={`${testID}-never-cut`} className="text-xs text-muted-foreground">
            Never cut
        </Text>
    )
}
