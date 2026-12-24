import {
    centeredLiftFor,
    keyboardCap,
    keyboardLiftFor,
    keyboardOverlap,
} from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { describe, expect, it, vi } from 'vitest'

// Only the hook of the file uses it, and Node cannot load it
vi.mock('react-native-reanimated', () => ({ useSharedValue: vi.fn(), withTiming: vi.fn() }))

// A phone host: below a 59pt status bar, ending at an 83pt tab bar on an 852pt screen.
const host = { y: 59, height: 710 }

describe('keyboardOverlap', () => {
    it('is the part of the host under the keyboard top', () => {
        // keyboard top at 516: the host ends at 769, so 253pt are covered
        expect(keyboardOverlap(host, 516)).toBe(253)
    })

    it('is 0 when the keyboard ends above the host bottom (the window resized)', () => {
        expect(keyboardOverlap(host, 800)).toBe(0)
    })

    it('never exceeds the host height', () => {
        expect(keyboardOverlap(host, 0)).toBe(710)
    })
})

describe('keyboardLiftFor', () => {
    it('lifts a bottom sheet by the overlap, less the home-indicator padding', () => {
        expect(keyboardLiftFor('bottom', 300, 34)).toBe(266)
        expect(keyboardLiftFor('bottom', 300, 0)).toBe(300)
    })

    it('does not lift a top sheet', () => {
        expect(keyboardLiftFor('top', 300, 0)).toBe(0)
    })

    it('does not lower a sheet when the overlap is smaller than the padding', () => {
        expect(keyboardLiftFor('bottom', 10, 34)).toBe(0)
    })
})

describe('centeredLiftFor', () => {
    it('puts the middle of a dialog in the middle of the room between the status bar and the keyboard', () => {
        expect(centeredLiftFor(200, 0)).toBe(100)
        expect(centeredLiftFor(336, 59)).toBe(138.5)
    })

    it('does not lower a dialog', () => {
        expect(centeredLiftFor(0, 59)).toBe(0)
        expect(centeredLiftFor(20, 59)).toBe(0)
    })
})

describe('keyboardCap', () => {
    const base = { hostHeight: 710, paddingBottom: 0, topReserve: 0, maxHeightPercent: 0.85 }

    it('caps a bottom sheet to the room above the keyboard', () => {
        expect(keyboardCap({ ...base, side: 'bottom', overlap: 300 })).toBe(410)
    })

    it('keeps the normal cap when it is smaller than the room left', () => {
        expect(keyboardCap({ ...base, side: 'bottom', overlap: 50 })).toBeCloseTo(603.5)
    })

    it('leaves the status bar free for a bottom sheet in the root host', () => {
        expect(keyboardCap({ ...base, side: 'bottom', overlap: 300, topReserve: 59 })).toBe(351)
    })

    it('caps a top sheet so its bottom edge stays above the keyboard', () => {
        expect(keyboardCap({ ...base, side: 'top', overlap: 300 })).toBe(410)
    })

    it('is never negative', () => {
        expect(keyboardCap({ ...base, side: 'bottom', overlap: 710, topReserve: 59 })).toBe(0)
    })
})
