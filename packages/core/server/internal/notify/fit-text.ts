export interface TextLimits {
    /** Code points. A character that a person sees can have more than one. */
    characters: number
    /** Bytes of UTF-8. */
    bytes: number
}

const ELLIPSIS = '…'
const ELLIPSIS_BYTES = 3

const LINE_BREAK = /\r\n?/g
const LONE_SURROGATE = /\p{Surrogate}/gu
// The marks of the direction can show a text in another order than it has
const REMOVED = /(?![\n\t])\p{Control}|[\u202a-\u202e\u2066-\u2069]/gu

const JOINER = '\u200d'
// A code point that belongs to the character before it: a mark (also a variation selector and a keycap), a skin tone, a
// joiner, a tag of the flag of a region, and the later parts of a Korean syllable
const CONTINUES =
    /^(?:\p{Mark}|\p{Emoji_Modifier}|[\u200c-\u200d\u1160-\u11ff\ud7b0-\ud7fb]|[\u{e0020}-\u{e007f}])/u
const FLAG_HALF = /^\p{Regional_Indicator}/u

function bytesOf(char: string) {
    const point = char.codePointAt(0) ?? 0
    if (point < 0x80) return 1
    if (point < 0x800) return 2
    return point < 0x10000 ? 3 : 4
}

/**
 * The text within both limits, with `…` when it is cut. A cut is never inside a character that a person sees as one.
 * The engine of the server has no `Intl.Segmenter`, so the rules are here. A limit below the size of `…` gives an empty
 * text. Line breaks and tabs stay, and each other control character goes away.
 */
export function fitText(text: string, limits: TextLimits): string {
    const clean = text
        .replace(LINE_BREAK, '\n')
        // The surrogates go first: a removed character between two halves would make a pair of them
        .replace(LONE_SURROGATE, '\ufffd')
        .replace(REMOVED, '')
    let characters = 0
    let bytes = 0
    let length = 0
    let cut = 0
    let previous = ''
    let flagHalves = 0
    for (const char of clean) {
        const isFlagHalf = FLAG_HALF.test(char)
        const isInside =
            previous === JOINER || CONTINUES.test(char) || (isFlagHalf && flagHalves % 2 === 1)
        const hasRoom = characters < limits.characters && bytes + ELLIPSIS_BYTES <= limits.bytes
        if (!isInside && hasRoom) cut = length
        characters += 1
        bytes += bytesOf(char)
        if (characters > limits.characters || bytes > limits.bytes) {
            const isTooSmall = limits.characters < 1 || limits.bytes < ELLIPSIS_BYTES
            return isTooSmall ? '' : clean.slice(0, cut) + ELLIPSIS
        }
        length += char.length
        flagHalves = isFlagHalf ? flagHalves + 1 : 0
        previous = char
    }
    return clean
}
