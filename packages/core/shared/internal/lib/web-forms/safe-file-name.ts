// The name of a file of a visitor, which can be any text.

const MAX_NAME_BYTES = 255
const MAX_EXTENSION_BYTES = 16

// The engine of the server has no `TextEncoder`
const bytesOf = (text: string) => new Blob([text]).size

/** The name with no path and no control character, at most 255 bytes, and with its extension. */
export function safeFileName(name: string): string {
    const parts = name.replace(/\p{Cc}/gu, '').split(/[/\\]/)
    const base = (parts.at(-1) ?? '').trim()
    if (base === '' || base === '.' || base === '..') return 'file'
    if (bytesOf(base) <= MAX_NAME_BYTES) return base
    const dot = base.lastIndexOf('.')
    const tail = dot === -1 ? '' : base.slice(dot)
    const extension = bytesOf(tail) > MAX_EXTENSION_BYTES ? '' : tail
    let room = MAX_NAME_BYTES - bytesOf(extension)
    let start = ''
    // By character, so that no character is cut in two
    for (const character of base.slice(0, base.length - extension.length)) {
        room -= bytesOf(character)
        if (room < 0) break
        start += character
    }
    return start + extension
}
