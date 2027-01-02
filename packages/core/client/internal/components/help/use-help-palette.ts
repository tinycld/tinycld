import { noTopicText } from '@tinycld/core/client/internal/components/help/help-texts'
import { useHelpSearch } from '@tinycld/core/client/internal/lib/help/use-help-search'
import { isComposingKey, type PressedKey } from '@tinycld/core/client/internal/lib/is-composing-key'
import { useRowScroll } from '@tinycld/core/client/internal/lib/use-row-scroll'
import { openHelp } from '@tinycld/core/client/lib/help/open-help'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import type { TextInputKeyPressEvent } from 'react-native'

/** The rows of the help search, the selected one, and the keys of its field. */
export function useHelpPalette() {
    const { query, selectedIndex, setQuery, setSelectedIndex, close } = useHelpSearchStore()
    const { topics, isLoading, isIncomplete } = useHelpSearch(query, { isActive: true })
    // Each row has the same height, because each of its two texts has one line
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
        const native: PressedKey = event.nativeEvent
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
