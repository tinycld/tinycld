/** The start of the text that has at most `maxBytes` bytes of UTF-8. It never has half of a surrogate pair. */
export function cutText(text: string, maxBytes: number) {
    // A unit of a text has at most three bytes
    if (text.length * 3 <= maxBytes) return text
    let bytes = 0
    let end = 0
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        if (code < 0x80) bytes += 1
        else if (code < 0x800) bytes += 2
        else bytes += code < 0x10000 ? 3 : 4
        if (bytes > maxBytes) return text.slice(0, end)
        end += char.length
    }
    return text
}
