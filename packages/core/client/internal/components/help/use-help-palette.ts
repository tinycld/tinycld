import { useHelpSearch } from '@tinycld/core/client/internal/lib/help/use-help-search'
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
    return {
        scrollView,
        onListLayout: (event: LayoutChangeEvent) => {
            heights.current.list = event.nativeEvent.layout.height
        },
        onRowLayout: (event: LayoutChangeEvent) => {
            heights.current.row = event.nativeEvent.layout.height
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            offset.current = event.nativeEvent.contentOffset.y
        },
        showRow: (index: number) => {
            const { list, row } = heights.current
            const top = index * row
            const bottom = top + row
            const isAbove = top < offset.current
            if (!isAbove && bottom <= offset.current + list) return
            scrollView.current?.scrollTo({ y: isAbove ? top : bottom - list, animated: false })
        },
    }
}

/** A key of an input method, such as the Enter that takes a word, does not belong to the search. */
const isComposing = ({ isComposing, keyCode }: { isComposing?: boolean; keyCode?: number }) =>
    isComposing === true || keyCode === 229

/** The rows of the help search, the selected one, and the keys of its field. */
export function useHelpPalette() {
    const { query, selectedIndex, setQuery, setSelectedIndex, close } = useHelpSearchStore()
    const { topics, isLoading } = useHelpSearch(query, { isActive: true })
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
        if (isComposing(native)) return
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
        isLoading,
        selected,
        setSelectedIndex,
        list,
        pick,
        pickSelected: () => pick(topics[selected]),
        onKeyPress,
        close,
    }
}
