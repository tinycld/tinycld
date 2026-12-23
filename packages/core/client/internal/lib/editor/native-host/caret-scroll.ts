import { createContext } from 'react'

/** Between the caret and the edge of the view. */
const GAP_PX = 12

/** In px from the top of the text of the page. */
export interface CaretPlace {
    top: number
    bottom: number
}

/** The view that scrolls around a native editor. The page of the editor cannot scroll it. */
export interface CaretScroll {
    /** Scrolls until the caret shows. `editorTop` gives the top of the editor in the window. */
    reveal: (caret: CaretPlace, editorTop: () => Promise<number | null>) => Promise<void>
}

export const CaretScrollContext = createContext<CaretScroll | null>(null)

interface CaretInView extends CaretPlace {
    viewTop: number
    viewBottom: number
    offset: number
}

/** The new scroll offset, or null when the caret shows. All places are in the window. */
export function offsetForCaret(at: CaretInView): number | null {
    const below = at.bottom + GAP_PX - at.viewBottom
    if (below > 0) return at.offset + below
    const above = at.viewTop + GAP_PX - at.top
    return above > 0 && at.offset > 0 ? Math.max(0, at.offset - above) : null
}
