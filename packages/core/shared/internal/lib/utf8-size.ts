// The engine of the server has no `TextEncoder`
export function utf8Bytes(character: string): number {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x80) return 1
    if (code < 0x800) return 2
    return code < 0x10000 ? 3 : 4
}

/** The bytes of `text` as UTF-8. */
export function utf8Size(text: string): number {
    let size = 0
    for (const character of text) size += utf8Bytes(character)
    return size
}
