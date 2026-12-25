import { useCallback, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/**
 * A button of a row that can be out of the page. `focus` gives false when it is: the button then gets the focus when it
 * comes in, which can be after the end of `scrollToIndex`. `forget` ends that wait.
 */
export function useFocusTarget() {
    const button = useRef<ViewInstance>(null)
    const isAwaited = useRef(false)
    const ref = useCallback((instance: ViewInstance | null) => {
        button.current = instance
        if (instance === null || !isAwaited.current) return
        isAwaited.current = false
        instance.focus()
    }, [])
    const focus = () => {
        isAwaited.current = button.current === null
        button.current?.focus()
        return !isAwaited.current
    }
    const forget = useCallback(() => {
        isAwaited.current = false
    }, [])
    return { ref, focus, forget }
}

/** False when the person moved the focus away from `target`. Native does not tell where the focus is. */
export function isFocusLeftOn(target: ViewInstance | null): boolean {
    if (Platform.OS !== 'web') return true
    const active: unknown = document.activeElement
    return active === null || active === document.body || active === target
}
