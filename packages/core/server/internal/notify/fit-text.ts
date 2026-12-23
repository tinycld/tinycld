export interface TextLimits {
    /** Code points. A character that a person sees can have more than one. */
    characters: number
    /** Bytes of UTF-8. */
    bytes: number
}

const ELLIPSIS = '…'
const ELLIPSIS_BYTES = 3

const LINE_BREAK = /[\n\r\u2028\u2029]/
const LONE_SURROGATE = /\p{Surrogate}/u
// The marks of the direction can show a text in another order than it has
const REMOVED = /(?!\t)\p{Control}|[\u202a-\u202e\u2066-\u2069]/u

const JOINER = '\u200d'
// A code point that belongs to the character before it: a mark (also a variation selector and a keycap), a skin tone, a
// joiner, a tag of the flag of a region, the later parts of a Korean syllable, a Thai or Lao vowel, and a voiced mark of
// half width. The list is not complete: a cut can divide a group of consonants of some scripts of India.
const CONTINUES =
    /^(?:\p{Mark}|\p{Emoji_Modifier}|[\u0e33\u0eb3\u200c-\u200d\u1160-\u11ff\ud7b0-\ud7fb\uff9e\uff9f]|[\u{e0020}-\u{e007f}])/u
const FLAG_HALF = /^\p{Regional_Indicator}/u

function bytesOf(char: string) {
    const point = char.codePointAt(0) ?? 0
    if (point < 0x80) return 1
    if (point < 0x800) return 2
    return point < 0x10000 ? 3 : 4
}

/** The code points that stay. One at a time, so that a caller who stops early does no work for the rest of a long text. */
function* cleanChars(text: string) {
    let previous = ''
    for (const char of text) {
        const isSecondOfBreak = previous === '\r' && char === '\n'
        previous = char
        if (isSecondOfBreak) continue
        if (LINE_BREAK.test(char)) yield '\n'
        else if (LONE_SURROGATE.test(char)) yield '\ufffd'
        else if (!REMOVED.test(char)) yield char
    }
}

/**
 * The text within both limits, with `…` when it is cut. A cut is not inside a character that a person sees as one, with
 * the exception at `CONTINUES`. The engine of the server has no `Intl.Segmenter`, so the rules are here. A limit below
 * the size of `…` gives an empty text. Tabs stay, each line break becomes `\n`, and other control characters go away.
 */
export function fitText(text: string, limits: TextLimits): string {
    let kept = ''
    let characters = 0
    let bytes = 0
    let cut = 0
    let previous = ''
    let flagHalves = 0
    for (const char of cleanChars(text)) {
        const isFlagHalf = FLAG_HALF.test(char)
        const isInside =
            previous === JOINER || CONTINUES.test(char) || (isFlagHalf && flagHalves % 2 === 1)
        const hasRoom = characters < limits.characters && bytes + ELLIPSIS_BYTES <= limits.bytes
        if (!isInside && hasRoom) cut = kept.length
        characters += 1
        bytes += bytesOf(char)
        if (characters > limits.characters || bytes > limits.bytes) {
            const isTooSmall = limits.characters < 1 || limits.bytes < ELLIPSIS_BYTES
            return isTooSmall ? '' : kept.slice(0, cut) + ELLIPSIS
        }
        kept += char
        flagHalves = isFlagHalf ? flagHalves + 1 : 0
        previous = char
    }
    return kept
}
