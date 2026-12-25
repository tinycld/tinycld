import { CaretScrollContext } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { onDrawn } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { useCallback, useContext, useEffect, useRef } from 'react'
import { Platform, TextInput, type ViewInstance } from 'react-native'

/**
 * On a phone, shows the whole of a view above the keyboard while a field in it has the focus: the field, what opens
 * below it and its buttons. It asks the scroll view around it, which is the list of the drawer or an `EditorScrollView`.
 * With no such view, nothing scrolls. A browser scrolls to a field by itself.
 *
 * Give the props to the view.
 */
export function useKeepInView() {
    const scroll = useContext(CaretScrollContext)
    const ref = useRef<ViewInstance>(null)

    const show = useCallback(() => {
        const view = ref.current
        // First: a page in a browser has no list of the inputs that have the focus
        if (Platform.OS === 'web' || !scroll || !view) return
        const field = TextInput.State.currentlyFocusedInput()
        if (!field || !view.contains(field)) return
        view.measureInWindow((_x, top, _width, height) => {
            void scroll.reveal({ top: 0, bottom: height }, async () => top)
        })
    }, [scroll])
    // Another `scroll` is another height of what is around. The new layout is there only after a draw.
    useEffect(() => onDrawn(show), [show])

    // A change of the size: the list of people, or an error
    return { ref, onLayout: show, onFocus: show }
}
