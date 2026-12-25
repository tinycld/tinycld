import { offsetForCaret } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'

interface PartInList {
    /** Of the part that must show, in the window. */
    top: number
    bottom: number
    viewTop: number
    viewBottom: number
    offset: number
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
