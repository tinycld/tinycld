import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Ban } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { COLOR_PALETTE, type Swatch } from './palette'

// `cell` is what takes the press, and `dot` is the circle in it.
interface GridLayout {
    columns: number
    cell: number
    dot: number
    gap: number
}

const FOR_MOUSE: GridLayout = { columns: 10, cell: 18, dot: 18, gap: 4 }

// For a finger: 44 px is the smallest target of the platforms. Ten of them
// do not fit a phone, and a hitSlop would overlap the next swatch. Five is
// half a row of the palette, so each hue keeps its column.
const FOR_TOUCH: GridLayout = { columns: 5, cell: 44, dot: 32, gap: 0 }

const GRID_PADDING = 8

const widthOf = ({ columns, cell, gap }: GridLayout) => columns * cell + (columns - 1) * gap

// Width of the rendered grid in CSS px, the same for both layouts.
// Exported so menu/popover hosts can size their content container to
// match — avoids flex-wrap reflow on first paint.
export const COLOR_PICKER_GRID_WIDTH = widthOf(FOR_MOUSE) + GRID_PADDING * 2

export interface ColorPickerGridProps {
    selected: string | undefined
    onSelect: (hex: string) => void
    // Optional palette override. Defaults to COLOR_PALETTE (80 swatches
    // in a 10-wide grid). Pass BORDERS_PALETTE (or any narrower set)
    // when the host context needs a compact picker.
    palette?: readonly Swatch[]
    // When true, prepend a Clear row above the grid that calls
    // onSelect(''). For a cell fill or a text color — the empty string
    // means "no override; inherit from cell defaults". Label and form
    // contexts where a color is required leave this false.
    showClear?: boolean
    // Optional label for the Clear row. Defaults to "Clear".
    clearLabel?: string
}

// ColorPickerGrid renders the swatch grid and (optionally) a Clear
// row. It is a presentational component — the host is responsible
// for the surrounding popover / menu / dialog container, the
// trigger button, and any state binding.
export function ColorPickerGrid({
    selected,
    onSelect,
    palette = COLOR_PALETTE,
    showClear = false,
    clearLabel = 'Clear',
}: ColorPickerGridProps) {
    const layout = useCoarsePointer() ? FOR_TOUCH : FOR_MOUSE
    const swatches = palette.map(swatch => (
        <SwatchButton
            key={swatch.label}
            swatch={swatch}
            layout={layout}
            isActive={(selected ?? '') === swatch.hex}
            onPress={() => onSelect(swatch.hex)}
        />
    ))

    return (
        <View
            style={{
                paddingVertical: GRID_PADDING,
                paddingHorizontal: (COLOR_PICKER_GRID_WIDTH - widthOf(layout)) / 2,
                gap: 6,
                width: COLOR_PICKER_GRID_WIDTH,
            }}
        >
            <ClearRow
                isVisible={showClear}
                isActive={!selected}
                label={clearLabel}
                minHeight={layout.cell}
                onPress={() => onSelect('')}
            />
            <View className="flex-row flex-wrap" style={{ gap: layout.gap }}>
                {swatches}
            </View>
        </View>
    )
}

interface SwatchButtonProps {
    swatch: Swatch
    layout: GridLayout
    isActive: boolean
    onPress: () => void
}

function SwatchButton({ swatch, layout, isActive, onPress }: SwatchButtonProps) {
    const border = useThemeColor('border')
    // Not `accent`, which is a fill: in light mode it is almost the color of the page
    const ring = useThemeColor('accent-foreground')
    return (
        <Pressable
            onPress={onPress}
            accessibilityLabel={swatch.label}
            accessibilityRole="button"
            {...pressedA11y(isActive)}
            className="items-center justify-center rounded-full"
            style={{ width: layout.cell, height: layout.cell }}
        >
            <View
                style={{
                    width: layout.dot,
                    height: layout.dot,
                    borderRadius: layout.dot / 2,
                    borderWidth: isActive ? 2 : 1,
                    borderColor: isActive ? ring : border,
                    backgroundColor: swatch.hex,
                }}
            />
        </Pressable>
    )
}

interface ClearRowProps {
    isVisible: boolean
    isActive: boolean
    label: string
    minHeight: number
    onPress: () => void
}

function ClearRow({ isVisible, isActive, label, minHeight, onPress }: ClearRowProps) {
    const fg = useThemeColor('foreground')
    const border = useThemeColor('border')
    if (!isVisible) return null
    return (
        <>
            <Pressable
                onPress={onPress}
                accessibilityLabel={label}
                accessibilityRole="button"
                {...pressedA11y(isActive)}
                className="flex-row items-center rounded"
                style={{ minHeight, paddingVertical: 6, paddingHorizontal: 4, gap: 8 }}
            >
                <Ban size={14} color={fg} />
                <Text style={{ fontSize: 13, color: fg }}>{label}</Text>
            </Pressable>
            <View style={{ height: 1, backgroundColor: border }} />
        </>
    )
}
