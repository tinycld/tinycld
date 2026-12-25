import { AVATAR_THUMBS } from '@tinycld/core/shared/internal/lib/avatar-thumbs'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { relativeLuminance } from '@tinycld/core/shared/lib/color-utils'

/** The values of `users.avatar_color`. Each one has its color tokens `avatar-<name>` in `global.css`. */
export const AVATAR_COLORS = [
    'blue',
    'green',
    'purple',
    'orange',
    'pink',
    'red',
    'yellow',
    'teal',
] as const

export type AvatarColor = (typeof AVATAR_COLORS)[number]

const isAvatarColor = (value: unknown): value is AvatarColor =>
    AVATAR_COLORS.some(name => name === value)

function hashString(value: string): number {
    let hash = 0
    for (let i = 0; i < value.length; i++) {
        hash = (hash << 5) - hash + value.charCodeAt(i)
        hash |= 0
    }
    return Math.abs(hash)
}

/**
 * The color of a person: the `chosen` one, or else always the same one for `key`. Pass an id as the key and not a name,
 * so that a new name does not change the color. An unknown color counts as none.
 */
export function avatarColor(key: string, chosen?: string | null): AvatarColor {
    if (isAvatarColor(chosen)) return chosen
    return AVATAR_COLORS[hashString(key) % AVATAR_COLORS.length]
}

/** The text color, black or white, with the higher contrast (WCAG) on a background of any color. */
export function readableForegroundFor(backgroundColor: string): 'black' | 'white' {
    const luminance = relativeLuminance(backgroundColor)
    const ofBlack = (luminance + 0.05) / 0.05
    const ofWhite = 1.05 / (luminance + 0.05)
    return ofBlack >= ofWhite ? 'black' : 'white'
}

// By code point: half of an emoji is not a letter
const firstLetters = (text: string) => [...text].slice(0, 2).join('').toUpperCase()
const initialsOf = (first: string, last: string) =>
    [first, last]
        .map(word => [...word][0])
        .join('')
        .toUpperCase()

/**
 * Two letters for a person: the first and the last name, or else the part of the email before the `@`, which is often
 * all that a share dialog knows.
 */
export function resolveInitials(name: string, email?: string | null): string {
    const source = name.trim() || (email ?? '').trim()
    if (!source) return '?'

    const words = source.split(/\s+/)
    if (words.length >= 2) return initialsOf(words[0], words[words.length - 1])

    const [local] = source.split('@')
    if (local === '' || local === source) return firstLetters(source)
    const parts = local.split(/[._-]/).filter(Boolean)
    return parts.length >= 2 ? initialsOf(parts[0], parts[1]) : firstLetters(local)
}

/**
 * Where the picture is in the circle. `x` and `y` are the focal point, from 0 to 1. `zoom` 1 is a picture that just
 * covers the circle. `aspect` is the width of the picture for a height of 1: without it, nobody could place a tall or a
 * wide picture before it loads.
 */
export interface CropRect {
    x: number
    y: number
    zoom: number
    aspect: number
}

/** The center square of a picture of any aspect. */
export const DEFAULT_CROP: CropRect = { x: 0.5, y: 0.5, zoom: 1, aspect: 1 }

export const MAX_ZOOM = 8

/**
 * The longest picture that the frame can reach to its ends. A stored photo has at most 1024 px, so the short side of a
 * longer one is less than 102 px, too few for a circle. Its two ends are cut.
 */
const MAX_ASPECT = 10

// The two functions below and `cropToTransform` are worklets: on a device, the crop dialog calls them for each frame of a
// gesture, away from the JS thread.
function clampNumber(value: number, min: number, max: number): number {
    'worklet'
    if (!Number.isFinite(value)) return min
    return Math.min(max, Math.max(min, value))
}

export function clampCrop(rect: CropRect): CropRect {
    'worklet'
    return {
        x: clampNumber(rect.x, 0, 1),
        y: clampNumber(rect.y, 0, 1),
        zoom: clampNumber(rect.zoom, 1, MAX_ZOOM),
        // Each other value shows a wrong part of the picture, and a square shows its center
        aspect: Number.isFinite(rect.aspect)
            ? clampNumber(rect.aspect, 1 / MAX_ASPECT, MAX_ASPECT)
            : 1,
    }
}

const storedCrop = z.object({
    x: z.number(),
    y: z.number(),
    zoom: z.number(),
    aspect: z.number(),
})

/** The crop in a text of `serializeCrop`, or null when the text is no crop. */
export function readCrop(raw: string): CropRect | null {
    try {
        return clampCrop(storedCrop.parse(JSON.parse(raw)))
    } catch {
        return null
    }
}

/** The crop in `users.avatar_crop`. A bad text gives the center of the picture. */
export function parseCrop(raw: string | null | undefined): CropRect {
    return (raw && readCrop(raw)) || DEFAULT_CROP
}

export function serializeCrop(rect: CropRect): string {
    return JSON.stringify(clampCrop(rect))
}

/** The thumbnail for a crop. The one of a square is cut, so a tall or a wide picture needs another one. */
export function avatarThumbOf({ aspect }: CropRect): (typeof AVATAR_THUMBS)[number] {
    const [square, tall, wide] = AVATAR_THUMBS
    if (aspect === 1) return square
    return aspect < 1 ? tall : wide
}

/**
 * The box of the picture in a frame of `size`, for `Avatar` and also for the dialog that sets the crop: what the user
 * sees there must be what the others see later. The picture always covers the frame, and at zoom 1 its short side is as
 * long as the frame.
 */
export function cropToTransform(
    rect: CropRect,
    size: number
): { width: number; height: number; translateX: number; translateY: number } {
    'worklet'
    const { x, y, zoom, aspect } = clampCrop(rect)
    const short = size * zoom
    const width = short * Math.max(1, aspect)
    const height = short * Math.max(1, 1 / aspect)
    return {
        width,
        height,
        // Not -0
        translateX: (size - width) * x || 0,
        translateY: (size - height) * y || 0,
    }
}

/**
 * The longest texts of an avatar, for the form and for the server. In code points, as `max` of zod counts: a family with
 * skin colors is one emoji, and it has 11 of them.
 */
const AVATAR_TEXT_LENGTHS = { avatar_crop: 200, avatar_color: 20, avatar_emoji: 16 } as const

// `length` can count a code point two times. It comes first, so that nothing splits a very long text
const isAtMost = (text: string, max: number) => text.length <= 2 * max && [...text].length <= max

export type AvatarTextField = keyof typeof AVATAR_TEXT_LENGTHS

/** The rules of a form for the three texts of an avatar. Null clears a field. */
export const avatarTextsSchema = z.object({
    avatar_crop: z.string().max(AVATAR_TEXT_LENGTHS.avatar_crop).nullable(),
    avatar_color: z.string().max(AVATAR_TEXT_LENGTHS.avatar_color).nullable(),
    avatar_emoji: z.string().max(AVATAR_TEXT_LENGTHS.avatar_emoji).nullable(),
})

/** Whether the server stores `text` in the field: it is not too long, and it is a crop or the name of a color. */
export function isAvatarText(field: AvatarTextField, text: string): boolean {
    // First, so that nothing reads a very long text
    if (!isAtMost(text, AVATAR_TEXT_LENGTHS[field])) return false
    if (text === '' || field === 'avatar_emoji') return true
    return field === 'avatar_crop' ? readCrop(text) !== null : isAvatarColor(text)
}
