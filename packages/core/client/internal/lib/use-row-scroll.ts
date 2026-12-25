import { useRef } from 'react'
import type {
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    ScrollViewInstance,
} from 'react-native'

/** Keeps the row that the keys select on the screen. Each row of the list must have the same height. */
export function useRowScroll() {
    const scrollView = useRef<ScrollViewInstance>(null)
    const heights = useRef({ list: 0, row: 0 })
    const offset = useRef(0)
    // The sizes come some time after the rows show, and a key can come before them
    const waitingRow = useRef<number | null>(null)

    const showRow = (index: number) => {
        const { list, row } = heights.current
        const isMeasured = list > 0 && row > 0
        waitingRow.current = isMeasured ? null : index
        if (!isMeasured) return
        const top = index * row
        const bottom = top + row
        const isAbove = top < offset.current
        if (!isAbove && bottom <= offset.current + list) return
        scrollView.current?.scrollTo({ y: isAbove ? top : bottom - list, animated: false })
    }
    const onMeasured = () => {
        if (waitingRow.current !== null) showRow(waitingRow.current)
    }
    return {
        scrollView,
        showRow,
        onListLayout: (event: LayoutChangeEvent) => {
            heights.current.list = event.nativeEvent.layout.height
            onMeasured()
        },
        onRowLayout: (event: LayoutChangeEvent) => {
            heights.current.row = event.nativeEvent.layout.height
            onMeasured()
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            offset.current = event.nativeEvent.contentOffset.y
        },
    }
}
