import {
    placePopover,
    placeSubmenu,
    sheetSideForAnchor,
} from '@tinycld/core/client/ui/popover/place'
import { describe, expect, it } from 'vitest'

const viewport = { width: 1000, height: 600 }
const anchor = { x: 400, y: 100, width: 80, height: 30 }
const size = { width: 200, height: 150 }

describe('placePopover', () => {
    it('sits below the anchor, aligned to its start, by default', () => {
        const result = placePopover({ anchor, size, viewport })
        expect(result.side).toBe('bottom')
        expect(result.left).toBe(400)
        expect(result.top).toBe(100 + 30 + 4)
    })

    it('aligns end and center on the anchor', () => {
        expect(placePopover({ anchor, size, viewport, placement: 'bottom-end' }).left).toBe(
            400 + 80 - 200
        )
        expect(placePopover({ anchor, size, viewport, placement: 'bottom-center' }).left).toBe(
            400 + 40 - 100
        )
    })

    it('flips above when there is no room below and enough above', () => {
        const low = { ...anchor, y: 500 }
        const result = placePopover({ anchor: low, size, viewport })
        expect(result.side).toBe('top')
        expect(result.top).toBe(500 - 4 - 150)
    })

    it('stays on the side with more room and caps the height when neither side fits', () => {
        const tall = { width: 200, height: 900 }
        const result = placePopover({ anchor, size: tall, viewport })
        // 100px above, 466px below: below wins, capped to what is there.
        expect(result.side).toBe('bottom')
        expect(result.maxHeight).toBe(600 - 130 - 4 - 8)
        // The capped surface still ends inside the viewport.
        expect(result.top + result.maxHeight).toBeLessThanOrEqual(600 - 8)
    })

    it('clamps a start-aligned surface off the right edge back inside', () => {
        const nearEdge = { ...anchor, x: 900 }
        const result = placePopover({ anchor: nearEdge, size, viewport })
        expect(result.left).toBe(1000 - 200 - 8)
    })

    it('clamps an end-aligned surface off the left edge back inside', () => {
        const nearEdge = { ...anchor, x: 20 }
        const result = placePopover({ anchor: nearEdge, size, viewport, placement: 'bottom-end' })
        expect(result.left).toBe(8)
    })

    it('opens to the right of the anchor and flips left at the edge', () => {
        const right = placePopover({ anchor, size, viewport, placement: 'right' })
        expect(right.side).toBe('right')
        expect(right.left).toBe(400 + 80 + 4)
        expect(right.top).toBe(100)

        const nearEdge = { ...anchor, x: 900 }
        const flipped = placePopover({ anchor: nearEdge, size, viewport, placement: 'right' })
        expect(flipped.side).toBe('left')
        expect(flipped.left).toBe(900 - 4 - 200)
    })

    // A phone on its side: a clock above, a camera at the left, a home indicator below
    const insets = { top: 28, left: 50, bottom: 24, right: 0 }

    it('stays out of the system bars beside its anchor', () => {
        const tall = { width: 200, height: 900 }
        const rail = { x: 10, y: 560, width: 40, height: 30 }
        const props = { anchor: rail, viewport, insets, placement: 'right-end' } as const
        const result = placePopover({ ...props, size: tall })
        expect(result.top).toBe(28 + 8)
        expect(result.maxHeight).toBe(600 - 28 - 24 - 2 * 8)
        // It fits, so only its foot is in the way
        expect(placePopover({ ...props, size }).top).toBe(600 - 150 - 24 - 8)
    })

    it('stays out of the system bars above and below its anchor', () => {
        const tall = { width: 200, height: 900 }
        const below = placePopover({ anchor, size: tall, viewport, insets })
        expect(below.maxHeight).toBe(600 - 130 - 4 - 8 - 24)
        const low = { ...anchor, x: 0, y: 500 }
        const above = placePopover({ anchor: low, size: tall, viewport, insets })
        expect(above).toMatchObject({ side: 'top', top: 28 + 8, left: 50 + 8 })
        expect(above.maxHeight).toBe(500 - 4 - 8 - 28)
    })

    it('treats an unmeasured surface as zero-sized rather than guessing', () => {
        const result = placePopover({ anchor, size: null, viewport })
        expect(result.left).toBe(400)
        expect(result.top).toBe(134)
    })

    it('places from a point anchor for a context menu', () => {
        const point = { x: 650, y: 300, width: 0, height: 0 }
        const result = placePopover({ anchor: point, size, viewport })
        expect(result.left).toBe(650)
        expect(result.top).toBe(304)
    })
})

describe('placeSubmenu', () => {
    const parent = { x: 300, y: 100, width: 220, height: 300 }
    const row = { x: 300, y: 180, width: 220, height: 36 }

    it('opens beside the parent, level with its row, overlapping the edge', () => {
        const result = placeSubmenu({ parent, row, size, viewport })
        expect(result.left).toBe(300 + 220 - 4)
        expect(result.top).toBe(180 - 4)
    })

    it('flips to the parent’s left when the right edge is in the way', () => {
        const nearEdge = { ...parent, x: 700 }
        const result = placeSubmenu({ parent: nearEdge, row: { ...row, x: 700 }, size, viewport })
        expect(result.left).toBe(700 - 200 + 4)
    })

    it('rises to stay inside the bottom edge', () => {
        const lowRow = { ...row, y: 560 }
        const result = placeSubmenu({ parent, row: lowRow, size, viewport })
        expect(result.top).toBe(600 - 150 - 8)
        const insets = { top: 28, left: 50, bottom: 24, right: 0 }
        const clear = placeSubmenu({ parent, row: lowRow, size, viewport, insets })
        expect(clear.top).toBe(600 - 150 - 8 - 24)
    })
})

describe('sheetSideForAnchor', () => {
    const height = 800

    it('hangs from the top for a trigger in the top half', () => {
        // A button in a screen header.
        expect(sheetSideForAnchor({ x: 0, y: 60, width: 80, height: 32 }, height)).toBe('top')
    })

    it('rests on the bottom for a trigger in the bottom half', () => {
        expect(sheetSideForAnchor({ x: 0, y: 700, width: 80, height: 32 }, height)).toBe('bottom')
    })

    it('measures from the anchor CENTRE, not its top edge', () => {
        // A tall trigger whose top is above the midpoint but whose bulk is
        // below it belongs to the bottom half.
        expect(sheetSideForAnchor({ x: 0, y: 380, width: 80, height: 200 }, height)).toBe('bottom')
    })

    it('treats a zero-size point anchor by its position', () => {
        expect(sheetSideForAnchor({ x: 10, y: 10, width: 0, height: 0 }, height)).toBe('top')
        expect(sheetSideForAnchor({ x: 10, y: 790, width: 0, height: 0 }, height)).toBe('bottom')
    })
})
