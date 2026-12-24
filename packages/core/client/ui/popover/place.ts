/**
 * Where an anchored surface goes. Pure arithmetic over rectangles, so every
 * rule here is pinned by `core/tests/unit/place-popover.test.ts` rather than
 * by an e2e run that happens to open a menu near an edge.
 */

export interface Rect {
    x: number
    y: number
    width: number
    height: number
}

export interface Size {
    width: number
    height: number
}

export type Side = 'top' | 'bottom' | 'left' | 'right'
export type Align = 'start' | 'center' | 'end'
/** `bottom-end`, `top`, `right-start`… A bare side aligns `start`. */
export type Placement = Side | `${Side}-${Align}`

export interface PlacementResult {
    /** Window coordinates of the surface's top-left corner. */
    top: number
    left: number
    /** Room on the resolved side; the surface scrolls inside it. */
    maxHeight: number
    maxWidth: number
    /** The side the surface ended up on, after any flip. */
    side: Side
}

/** What the system bars and the camera take from each edge of the viewport. */
interface Insets {
    top: number
    right: number
    bottom: number
    left: number
}

const GAP = 4
const MARGIN = 8
const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

/** The space to keep at each edge. */
const edgesOf = (margin: number, insets: Insets): Insets => ({
    top: margin + insets.top,
    right: margin + insets.right,
    bottom: margin + insets.bottom,
    left: margin + insets.left,
})

export function parsePlacement(placement: Placement): { side: Side; align: Align } {
    const [side, align] = placement.split('-') as [Side, Align | undefined]
    return { side, align: align ?? 'start' }
}

interface PlacePopoverArgs {
    anchor: Rect
    /** Null before the surface has measured itself; the result then assumes a zero-size surface. */
    size: Size | null
    viewport: Size
    placement?: Placement
    /** Space between anchor and surface. */
    gap?: number
    /** Space kept between the surface and the viewport edge, or the system bar at that edge. */
    margin?: number
    insets?: Insets
}

/**
 * Preferred side first. If the surface does not fit there, the opposite side
 * if it fits, else whichever side has more room — and the height is capped to
 * that room either way, so a surface taller than the viewport scrolls instead
 * of bouncing between two sides that each clip it.
 */
export function placePopover({
    anchor,
    size,
    viewport,
    placement = 'bottom',
    gap = GAP,
    margin = MARGIN,
    insets = NO_INSETS,
}: PlacePopoverArgs): PlacementResult {
    const { side: wanted, align } = parsePlacement(placement)
    const width = size?.width ?? 0
    const height = size?.height ?? 0
    const edges = edgesOf(margin, insets)

    const room = {
        top: anchor.y - gap - edges.top,
        bottom: viewport.height - (anchor.y + anchor.height) - gap - edges.bottom,
        left: anchor.x - gap - edges.left,
        right: viewport.width - (anchor.x + anchor.width) - gap - edges.right,
    }
    const side = resolveSide(wanted, room, side => (isVertical(side) ? height : width))

    let top: number
    let left: number
    if (isVertical(side)) {
        left = alignOn(align, anchor.x, anchor.width, width)
        top = side === 'bottom' ? anchor.y + anchor.height + gap : anchor.y - gap - height
    } else {
        top = alignOn(align, anchor.y, anchor.height, height)
        left = side === 'right' ? anchor.x + anchor.width + gap : anchor.x - gap - width
    }

    const maxHeight = isVertical(side) ? room[side] : viewport.height - edges.top - edges.bottom
    const maxWidth = isVertical(side) ? viewport.width - edges.left - edges.right : room[side]

    // Clamp into the viewport; a surface taller than its room is capped, so
    // clamping only ever moves it, never hides an edge.
    const shownHeight = Math.min(height, maxHeight)
    const shownWidth = Math.min(width, maxWidth)
    const lastLeft = viewport.width - shownWidth - edges.right
    const lastTop = viewport.height - shownHeight - edges.bottom
    left = clamp(left, edges.left, Math.max(edges.left, lastLeft))
    top = clamp(top, edges.top, Math.max(edges.top, lastTop))

    return { top, left, maxHeight, maxWidth, side }
}

function resolveSide(
    wanted: Side,
    room: Record<Side, number>,
    needed: (side: Side) => number
): Side {
    const opposite = OPPOSITE[wanted]
    if (room[wanted] >= needed(wanted)) return wanted
    if (room[opposite] >= needed(opposite)) return opposite
    return room[opposite] > room[wanted] ? opposite : wanted
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

function isVertical(side: Side): boolean {
    return side === 'top' || side === 'bottom'
}

function alignOn(align: Align, anchorStart: number, anchorSize: number, size: number): number {
    if (align === 'start') return anchorStart
    if (align === 'end') return anchorStart + anchorSize - size
    return anchorStart + anchorSize / 2 - size / 2
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max)
}

interface PlaceSubmenuArgs {
    /** The parent surface, window coordinates. */
    parent: Rect
    /** The row that opened the submenu, window coordinates. */
    row: Rect
    size: Size | null
    viewport: Size
    /** How far the submenu overlaps the parent's edge, so the two read as one surface. */
    overlap?: number
    /** The parent's top padding: lifts the submenu so its first row sits level with the trigger row. */
    lift?: number
    margin?: number
    insets?: Insets
}

/**
 * A submenu opens beside its parent, level with the row that opened it, and
 * flips to the parent's other side when the viewport edge is in the way.
 * Result is in window coordinates; the caller converts to the parent's box.
 */
export function placeSubmenu({
    parent,
    row,
    size,
    viewport,
    overlap = 4,
    lift = 4,
    margin = MARGIN,
    insets = NO_INSETS,
}: PlaceSubmenuArgs): { top: number; left: number } {
    const width = size?.width ?? 0
    const height = size?.height ?? 0
    const edges = edgesOf(margin, insets)

    let left = parent.x + parent.width - overlap
    if (left + width > viewport.width - edges.right) left = parent.x - width + overlap
    if (left < edges.left) left = edges.left

    const top = Math.min(row.y - lift, viewport.height - height - edges.bottom)

    return { top: Math.max(edges.top, top), left }
}

/**
 * Which edge a sheet should rest on for a given trigger: the one NEAREST it.
 *
 * A sheet that slides in from the far edge reads as unrelated to the control
 * that opened it — a Filter button sits in the header and its panel
 * used to rise from the bottom of the screen, crossing the whole viewport to
 * answer a tap at the top. Measuring the anchor's CENTRE (not its top) keeps a
 * tall trigger straddling the midpoint from flipping on a few pixels.
 *
 * Pure, so `core/tests/unit/place-popover.test.ts` pins it rather than an e2e
 * run that happens to open a menu near the middle of a screen.
 */
export function sheetSideForAnchor(anchor: Rect, viewportHeight: number): 'top' | 'bottom' {
    const centre = anchor.y + anchor.height / 2
    return centre < viewportHeight / 2 ? 'top' : 'bottom'
}
