import type { FlashListRef } from '@shopify/flash-list'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useCallback, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/**
 * A button of a row that can be out of the page. `focus` gives false when it is: the button then gets the focus when it
 * comes in, which can be after the end of `scrollToIndex`. A person who moves the focus before that keeps it. `forget`
 * ends the wait.
 */
export function useFocusTarget() {
    const button = useRef<ViewInstance>(null)
    /** While the button is awaited: what had the focus at the start of the wait. */
    const wait = useRef<{ from: unknown }>(undefined)
    const ref = useCallback((instance: ViewInstance | null) => {
        button.current = instance
        if (instance === null || wait.current === undefined) return
        const { from } = wait.current
        wait.current = undefined
        if (isFocusLeftOn(from)) moveFocus(instance)
    }, [])
    const focus = () => {
        const isThere = button.current !== null
        wait.current = isThere ? undefined : { from: activeElement() }
        if (button.current) moveFocus(button.current)
        return isThere
    }
    const forget = useCallback(() => {
        wait.current = undefined
    }, [])
    return { ref, focus, forget }
}

/** Scrolls only when the row is not on the screen: the next row after a delete stays where it is. */
export function showRow<Row extends { id: string }>(list: FlashListRef<Row> | null, rowId: string) {
    const index = list?.props.data?.findIndex(({ id }) => id === rowId) ?? -1
    if (list === null || index === -1) return false
    const { startIndex, endIndex } = list.computeVisibleIndices()
    const isOnScreen = index >= startIndex && index <= endIndex
    if (!isOnScreen) void list.scrollToIndex({ index, viewPosition: 0.5 })
    return true
}

/** Native does not tell where the focus is. */
const activeElement = (): unknown => (Platform.OS === 'web' ? document.activeElement : null)

/** False when the person moved the focus away from `target`. Always true on native. */
export function isFocusLeftOn(target: unknown): boolean {
    const active = activeElement()
    return (
        active === null || active === target || (Platform.OS === 'web' && active === document.body)
    )
}
