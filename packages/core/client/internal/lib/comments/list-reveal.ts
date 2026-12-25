import { offsetForCaret } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'

interface PartInList {
    /** Of the part that must show, in the window. */
    top: number
    bottom: number
    viewTop: number
    viewBottom: number
    offset: number
}

/**
 * The scroll offset of the list that shows. A list that comes in the place of another one, or back after a load, an
 * error or an empty chip, starts at 0, and tells no scroll for that.
 */
export function createListOffset() {
    let shown: string | null = null
    let offset = 0
    return {
        /** Which list is on the screen now, or null for none. */
        show(list: string | null) {
            if (list === shown) return
            shown = list
            offset = 0
        },
        note(next: number) {
            offset = next
        },
        get: () => offset,
    }
}

/** The space that `offsetForCaret` keeps at each edge. */
const EDGES_PX = 24

/**
 * The new scroll offset, or null when the part shows. A part that is taller than the list keeps its top in view: there
 * is the field in which the user types.
 */
export function offsetForPart(part: PartInList): number | null {
    const room = part.viewBottom - part.viewTop - EDGES_PX
    return offsetForCaret({ ...part, bottom: Math.min(part.bottom, part.top + room) })
}
