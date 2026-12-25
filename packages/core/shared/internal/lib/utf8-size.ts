// The engine of the server has no `TextEncoder`
export function utf8Bytes(character: string): number {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x80) return 1
    if (code < 0x800) return 2
    return code < 0x10000 ? 3 : 4
}

// A character of two or more bytes, and of three. A surrogate pair is two units of the first and four bytes
const ABOVE_ONE = /[\u0080-\uffff]+/g
const ABOVE_TWO = /[\u0800-\ud7ff\ue000-\uffff]+/g

/**
 * The bytes of `text` as UTF-8. By two replaces and no loop over the characters: the server has little time for a large
 * text.
 */
export function utf8Size(text: string): number {
    const count = (pattern: RegExp) => text.length - text.replace(pattern, '').length
    return text.length + count(ABOVE_ONE) + count(ABOVE_TWO)
}
