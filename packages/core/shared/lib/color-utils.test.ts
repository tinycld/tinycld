import { hexToRgb, hexToRgba, relativeLuminance } from '@tinycld/core/shared/lib/color-utils'
import { describe, expect, it } from 'vitest'

describe('hexToRgb', () => {
    it('parses 6-digit hex', () => {
        expect(hexToRgb('#3b82f6')).toEqual({ r: 0x3b, g: 0x82, b: 0xf6 })
    })

    it('parses 3-digit shorthand', () => {
        expect(hexToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255 })
        expect(hexToRgb('#f00')).toEqual({ r: 255, g: 0, b: 0 })
    })

    it('tolerates a missing leading hash', () => {
        expect(hexToRgb('3b82f6')).toEqual({ r: 0x3b, g: 0x82, b: 0xf6 })
    })

    it('falls back to black on malformed input rather than NaN', () => {
        expect(hexToRgb('not-a-color')).toEqual({ r: 0, g: 0, b: 0 })
        expect(hexToRgb('#12')).toEqual({ r: 0, g: 0, b: 0 })
        expect(hexToRgb('#zzzzzz')).toEqual({ r: 0, g: 0, b: 0 })
    })
})

describe('hexToRgba', () => {
    it('produces an rgba() string with the given alpha', () => {
        expect(hexToRgba('#3b82f6', 0.2)).toBe('rgba(59, 130, 246, 0.2)')
    })

    it('still works for shorthand hex', () => {
        expect(hexToRgba('#fff', 0.5)).toBe('rgba(255, 255, 255, 0.5)')
    })
})

describe('relativeLuminance', () => {
    it('is 0 for black and ~1 for white', () => {
        expect(relativeLuminance('#000000')).toBe(0)
        expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5)
    })

    it('ranks light colors above dark colors', () => {
        expect(relativeLuminance('#ffff00')).toBeGreaterThan(relativeLuminance('#3b82f6'))
        expect(relativeLuminance('#eab308')).toBeGreaterThan(relativeLuminance('#000000'))
    })
})
