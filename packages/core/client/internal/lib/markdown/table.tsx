import type { ReactNode } from 'react'
import { View, type ViewStyle } from 'react-native'

interface TableProps {
    header: ReactNode[][]
    rows: ReactNode[][][]
    tableStyle?: ViewStyle
    rowStyle?: ViewStyle
    cellStyle?: ViewStyle
    /** Gives the first column, with the shortcuts, a fifth of the width. */
    isShortcutTable: boolean
}

/**
 * A table with the width of its container. The table of the library takes its widths from the window and scrolls
 * sideways, so in a narrow drawer the second column is out of sight.
 */
export function MarkdownTable({
    header,
    rows,
    tableStyle,
    rowStyle,
    cellStyle,
    isShortcutTable,
}: TableProps) {
    const borderColor = tableStyle?.borderColor
    // The table has the top and the left line, and each cell its right and lower one: no line is there two times
    const outer: ViewStyle = { ...tableStyle, borderTopWidth: 1, borderLeftWidth: 1 }
    const cellStyleOf = (column: number): ViewStyle => ({
        flex: isShortcutTable && column > 0 ? 4 : 1,
        borderRightWidth: 1,
        borderBottomWidth: 1,
        borderColor,
        ...cellStyle,
    })
    const cellsOf = (cells: ReactNode[]) =>
        cells.map((cell, column) => (
            <View key={column} style={cellStyleOf(column)}>
                {cell}
            </View>
        ))
    const lines = [header, ...rows].map((cells, line) => (
        <View key={line} style={[{ flexDirection: 'row' }, rowStyle]}>
            {cellsOf(cells)}
        </View>
    ))
    return <View style={outer}>{lines}</View>
}
