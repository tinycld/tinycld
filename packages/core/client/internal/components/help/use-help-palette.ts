import { noTopicText } from '@tinycld/core/client/internal/components/help/help-texts'
import { useHelpSearch } from '@tinycld/core/client/internal/lib/help/use-help-search'
import { isComposingKey } from '@tinycld/core/client/internal/lib/is-composing-key'
import { openHelp } from '@tinycld/core/client/lib/help/open-help'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { useRef } from 'react'
import type {
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    ScrollViewInstance,
    TextInputKeyPressEvent,
} from 'react-native'

/** Keeps the selected row on the screen. Each row has the same height, because each of its two texts has one line. */
function useRowScroll() {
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

/** The rows of the help search, the selected one, and the keys of its field. */
export function useHelpPalette() {
    const { query, selectedIndex, setQuery, setSelectedIndex, close } = useHelpSearchStore()
    const { topics, isLoading, isIncomplete } = useHelpSearch(query, { isActive: true })
    const { showRow, ...list } = useRowScroll()
    // A text that arrives can make the list shorter
    const selected = Math.max(0, Math.min(selectedIndex, topics.length - 1))

    const select = (index: number) => {
        setSelectedIndex(index)
        showRow(index)
    }
    const pick = (topic: HelpTopic | undefined) => {
        if (topic === undefined) return
        close()
        openHelp(topic.id)
    }
    const onKeyPress = (event: TextInputKeyPressEvent) => {
        const native = event.nativeEvent as Partial<KeyboardEvent>
        if (isComposingKey(native)) return
        const count = topics.length
        const isModified = native.metaKey === true || native.ctrlKey === true
        if (native.key === 'ArrowDown' && count > 0) select((selected + 1) % count)
        else if (native.key === 'ArrowUp' && count > 0) select((selected - 1 + count) % count)
        // On web the shortcut does not reach the app from a field of React Native Web
        else if (native.key === '/' && isModified) close()
        else return
        event.preventDefault()
    }
    return {
        query,
        setQuery,
        topics,
        emptyText: noTopicText({ query, isLoading, isIncomplete }),
        selected,
        setSelectedIndex,
        list,
        pick,
        pickSelected: () => pick(topics[selected]),
        onKeyPress,
        close,
    }
}
