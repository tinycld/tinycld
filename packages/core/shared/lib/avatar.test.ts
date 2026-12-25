import { AVATAR_THUMBS } from '@tinycld/core/shared/internal/lib/avatar-thumbs'
import {
    AVATAR_COLORS,
    avatarColor,
    avatarTextsSchema,
    avatarThumbOf,
    clampCrop,
    cropToTransform,
    DEFAULT_CROP,
    isAvatarText,
    parseCrop,
    readableForegroundFor,
    readCrop,
    resolveInitials,
    serializeCrop,
} from '@tinycld/core/shared/lib/avatar'
import { describe, expect, it } from 'vitest'

describe('avatarColor', () => {
    it('always returns a color from the palette', () => {
        const keys = ['a', 'alice@example.com', 'rec_123', '', 'Зоя', '🙂', 'x'.repeat(500)]
        for (const key of keys) {
            expect(AVATAR_COLORS).toContain(avatarColor(key))
        }
    })

    // Another hash, or another order of the names, would change the color of each person
    it('gives a key the color that it always had', () => {
        expect(avatarColor('a')).toBe('green')
        expect(avatarColor('alice@example.com')).toBe('red')
    })

    it('gives the chosen color, and ignores one that is not in the palette', () => {
        expect(avatarColor('a', 'teal')).toBe('teal')
        for (const chosen of [null, undefined, '', '#ff0000', 'constructor']) {
            expect(avatarColor('a', chosen)).toBe(avatarColor('a'))
        }
    })

    it('spreads distinct keys across more than one bucket', () => {
        const ids = Array.from({ length: 64 }, (_, i) => `contact_${i}`)
        expect(new Set(ids.map(id => avatarColor(id))).size).toBeGreaterThan(1)
    })
})

describe('readableForegroundFor', () => {
    it.each([
        '#eab308',
        '#22c55e',
        '#f97316',
        '#06b6d4',
        '#e0f2fe',
        '#ffffff',
        '#777777',
    ])('is black on %s, where white has less contrast', background =>
        expect(readableForegroundFor(background)).toBe('black'))

    it.each([
        '#111111',
        '#0b8043',
        '#3f51b5',
        '#8e24aa',
        '#707070',
    ])('is white on %s, where black has less contrast', background =>
        expect(readableForegroundFor(background)).toBe('white'))
})

describe('avatarTextsSchema', () => {
    const none = { avatar_crop: null, avatar_color: null, avatar_emoji: null }

    it.each([
        ['avatar_crop', 200],
        ['avatar_color', 20],
        ['avatar_emoji', 16],
    ])('takes null and %s of at most %i characters', (field, max) => {
        const accepts = (value: string) =>
            avatarTextsSchema.safeParse({ ...none, [field]: value }).success
        expect(avatarTextsSchema.safeParse(none).success).toBe(true)
        expect(accepts('x'.repeat(max))).toBe(true)
        expect(accepts('x'.repeat(max + 1))).toBe(false)
    })

    it('counts an emoji in the same way as the server', () => {
        const family = '👨🏽‍👩🏽‍👧🏽‍👦🏽'
        for (const [emoji, isPermitted] of [
            [family, true],
            ['🦖'.repeat(16), true],
            ['🦖'.repeat(17), false],
            ['x'.repeat(33), false],
        ] as const) {
            const texts = { ...none, avatar_emoji: emoji }
            expect(avatarTextsSchema.safeParse(texts).success, emoji).toBe(isPermitted)
            expect(isAvatarText('avatar_emoji', emoji), emoji).toBe(isPermitted)
        }
    })
})

describe('resolveInitials', () => {
    it('takes first and last initial of a full name', () => {
        expect(resolveInitials('Ada Lovelace')).toBe('AL')
        expect(resolveInitials('Ada Byron Lovelace')).toBe('AL')
    })

    it('takes the first two letters of a single name', () => {
        expect(resolveInitials('Prince')).toBe('PR')
    })

    it('falls back to the email when the name is blank', () => {
        expect(resolveInitials('', 'ada.lovelace@example.com')).toBe('AL')
        expect(resolveInitials('   ', 'ada_lovelace@example.com')).toBe('AL')
        expect(resolveInitials('', 'ada-lovelace@example.com')).toBe('AL')
    })

    it('uses the first two letters of an unsplittable email local part', () => {
        expect(resolveInitials('', 'ada@example.com')).toBe('AD')
    })

    it('returns ? when there is nothing to work with', () => {
        expect(resolveInitials('')).toBe('?')
        expect(resolveInitials('', '')).toBe('?')
    })

    it('uppercases and handles non-ASCII names', () => {
        expect(resolveInitials('зоя павлова')).toBe('ЗП')
    })

    it('never cuts a character in two', () => {
        expect(resolveInitials('🦖 Rex')).toBe('🦖R')
        expect(resolveInitials('🦖🙂🦖')).toBe('🦖🙂')
    })

    it('reads a text that begins with @ as a name', () => {
        expect(resolveInitials('@ada')).toBe('@A')
    })
})

describe('parseCrop / serializeCrop', () => {
    it('round-trips a valid rect', () => {
        const rect = { x: 0.25, y: 0.75, zoom: 2, aspect: 1.5 }
        expect(parseCrop(serializeCrop(rect))).toEqual(rect)
    })

    it('returns the center-cover default for absent or malformed input', () => {
        expect(parseCrop(null)).toEqual(DEFAULT_CROP)
        expect(parseCrop(undefined)).toEqual(DEFAULT_CROP)
        expect(parseCrop('')).toEqual(DEFAULT_CROP)
        expect(parseCrop('not json')).toEqual(DEFAULT_CROP)
        expect(parseCrop('{"x":"a"}')).toEqual(DEFAULT_CROP)
        expect(parseCrop('null')).toEqual(DEFAULT_CROP)
    })

    it('can also say that a text is no crop', () => {
        const crop = { x: 0, y: 1, zoom: 2, aspect: 1.5 }
        expect(readCrop('{"x":0,"y":1,"zoom":2,"aspect":1.5}')).toEqual(crop)
        for (const text of ['', 'not json', 'null', '{"x":0,"y":1,"zoom":2}']) {
            expect(readCrop(text), text).toBeNull()
        }
    })

    it('clamps out-of-range stored values rather than trusting them', () => {
        const text = '{"x":5,"y":-2,"zoom":0.1,"aspect":1000}'
        expect(parseCrop(text)).toEqual({ x: 1, y: 0, zoom: 1, aspect: 10 })
    })

    it('writes a text that each field takes, also with long numbers', () => {
        const text = serializeCrop({ x: 1 / 3e-7, y: 1.1e-7 / 3, zoom: 10 / 3, aspect: 100 / 683 })
        expect(text.length).toBeLessThan(200)
    })
})

describe('clampCrop', () => {
    const middle = { x: 0.5, y: 0.5, zoom: 1, aspect: 1 }

    it('keeps an in-range rect unchanged', () => {
        const rect = { x: 0.4, y: 0.6, zoom: 1.5, aspect: 0.75 }
        expect(clampCrop(rect)).toEqual(rect)
    })

    it('clamps the focal point into [0,1]', () => {
        expect(clampCrop({ ...middle, x: -1, y: 2 })).toEqual({ ...middle, x: 0, y: 1 })
    })

    it('never allows zoom below 1 — the image must always cover the circle', () => {
        expect(clampCrop({ ...middle, zoom: 0.2 }).zoom).toBe(1)
    })

    it('caps zoom at the maximum', () => {
        expect(clampCrop({ ...middle, zoom: 99 }).zoom).toBe(8)
    })

    it('keeps the aspect between 1:10 and 10:1, and takes a square for one that is no number', () => {
        for (const [aspect, expected] of [
            [40, 10],
            [0.01, 0.1],
            [0, 0.1],
            [-3, 0.1],
            [Number.NaN, 1],
            [Number.POSITIVE_INFINITY, 1],
        ]) {
            expect(clampCrop({ ...middle, aspect }).aspect, String(aspect)).toBe(expected)
        }
    })
})

describe('avatarThumbOf', () => {
    it('gives a size that is not cut, with the short side as it is for a square', () => {
        expect(avatarThumbOf({ ...DEFAULT_CROP, aspect: 1.5 })).toBe('0x256')
        expect(avatarThumbOf({ ...DEFAULT_CROP, aspect: 0.5 })).toBe('256x0')
    })

    it('gives the center square for a square, and for a picture with no crop', () => {
        expect(avatarThumbOf(DEFAULT_CROP)).toBe('256x256')
        expect(avatarThumbOf(parseCrop(null))).toBe('256x256')
    })

    it('gives only sizes that the fields have', () => {
        for (const aspect of [0.1, 0.99, 1, 1.01, 10]) {
            expect(AVATAR_THUMBS).toContain(avatarThumbOf({ ...DEFAULT_CROP, aspect }))
        }
    })
})

describe('cropToTransform', () => {
    it('at the default rect, fills the frame exactly and centers it', () => {
        const t = cropToTransform(DEFAULT_CROP, 100)
        expect(t.width).toBe(100)
        expect(t.height).toBe(100)
        expect(t.translateX).toBe(0)
        expect(t.translateY).toBe(0)
    })

    it('scales the image up by the zoom factor', () => {
        const t = cropToTransform({ x: 0.5, y: 0.5, zoom: 2, aspect: 1 }, 100)
        expect(t.width).toBe(200)
        expect(t.height).toBe(200)
    })

    // Focal point right-of-center means the image slides LEFT (negative X).
    it('offsets toward the focal point', () => {
        const t = cropToTransform({ x: 1, y: 0.5, zoom: 2, aspect: 1 }, 100)
        expect(t.translateX).toBe(-100)
        expect(t.translateY).toBe(-50)
    })

    // Focal point below center means the image slides UP (negative Y).
    it('offsets vertically toward the focal point', () => {
        const t = cropToTransform({ x: 0.5, y: 1, zoom: 2, aspect: 1 }, 100)
        expect(t.translateY).toBe(-100)
        expect(t.translateX).toBe(-50)
    })

    it('offsets both axes independently', () => {
        const t = cropToTransform({ x: 0.25, y: 0.75, zoom: 3, aspect: 1 }, 100)
        expect(t.translateX).toBe(-50)
        expect(t.translateY).toBe(-150)
    })

    it('covers the frame with the short side, so each part of the long side can come in', () => {
        const top = { x: 0.5, y: 0, zoom: 1, aspect: 0.5 }
        expect(cropToTransform(top, 100)).toEqual({
            width: 100,
            height: 200,
            translateX: 0,
            translateY: 0,
        })
        expect(cropToTransform({ ...top, y: 1 }, 100).translateY).toBe(-100)
        const right = { x: 1, y: 0.5, zoom: 2, aspect: 3 }
        expect(cropToTransform(right, 100)).toEqual({
            width: 600,
            height: 200,
            translateX: -500,
            translateY: -50,
        })
    })

    it('never leaves a gap at any zoom, focal point or aspect', () => {
        for (const aspect of [Number.NaN, 0.01, 0.1, 0.7, 1, 1.5, 10, 100]) {
            for (const zoom of [1, 1.3, 2, 5, 8]) {
                for (const x of [0, 0.5, 1]) {
                    const t = cropToTransform({ x, y: x, zoom, aspect }, 100)
                    expect(t.translateX).toBeLessThanOrEqual(0)
                    expect(t.translateX).toBeGreaterThanOrEqual(100 - t.width)
                    expect(t.translateY).toBeLessThanOrEqual(0)
                    expect(t.translateY).toBeGreaterThanOrEqual(100 - t.height)
                }
            }
        }
    })
})
