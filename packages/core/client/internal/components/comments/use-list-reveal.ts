import { createListOffset } from '@tinycld/core/client/internal/lib/comments/list-reveal'
import {
    type CaretScroll,
    offsetForCaret,
} from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { useMemo, useRef, useState } from 'react'
import type {
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    ViewInstance,
} from 'react-native'

/**
 * Lets a part of a row ask the list to show it, as a view asks `EditorScrollView`. The box around the list gets
 * `hostRef` and `onHostLayout`. The keyboard makes that box smaller, and the list keeps its offset. `shownList` names
 * the list on the screen, and is null while there is none.
 */
export function useListReveal(scrollTo: (offset: number) => void, shownList: string | null) {
    const hostRef = useRef<ViewInstance>(null)
    const [offset] = useState(createListOffset)
    offset.show(shownList)
    const toOffset = useRef(scrollTo)
    toOffset.current = scrollTo
    const [height, setHeight] = useState(0)

    // Another value for another height of the list, so that the part with the focus asks again
    const scroll = useMemo<CaretScroll>(() => {
        void height
        return {
            reveal: async (part, partTop) => {
                const top = await partTop()
                if (top === null) return
                hostRef.current?.measureInWindow((_x, viewTop, _width, viewHeight) => {
                    const next = offsetForCaret({
                        top: top + part.top,
                        bottom: top + part.bottom,
                        viewTop,
                        viewBottom: viewTop + viewHeight,
                        offset: offset.get(),
                    })
                    if (next !== null) toOffset.current(next)
                })
            },
        }
    }, [height, offset])

    return {
        scroll,
        hostRef,
        onHostLayout: (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height),
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            offset.note(event.nativeEvent.contentOffset.y)
        },
    }
}
