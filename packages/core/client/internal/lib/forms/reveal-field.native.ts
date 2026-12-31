import { noteFieldScroll } from '@tinycld/core/client/internal/lib/show-in-scroll'
import type { RefObject } from 'react'
import type { ScrollViewInstance, ViewInstance } from 'react-native'

// Room above the field, so that its label is in sight
const ABOVE = 24

/** Brings the user to a field: the page scrolls to it. A screen with no scroll view of its own stays where it is. */
export function revealField(cell: ViewInstance, scroll?: RefObject<ScrollViewInstance | null>) {
    const view = scroll?.current
    const content = view?.getInnerViewRef()
    if (!view || !content) return
    cell.measureLayout(content, (_x, y) => {
        noteFieldScroll()
        view.scrollTo({ y: Math.max(0, y - ABOVE) })
    })
}
