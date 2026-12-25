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

/** Native does not tell where the focus is. */
const activeElement = (): unknown => (Platform.OS === 'web' ? document.activeElement : null)

/** False when the person moved the focus away from `target`. Always true on native. */
export function isFocusLeftOn(target: unknown): boolean {
    const active = activeElement()
    return active === null || active === target || active === document.body
}
