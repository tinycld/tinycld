// Control characters, half of a surrogate pair (`encodeURIComponent` throws on it), and the characters that change the
// direction of a text: with one of them, `invoice<U+202E>fdp.exe` shows as `invoiceexe.pdf`
const REMOVED = /[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu

/** The most bytes of a name on the usual file systems, and of the name of a stored file. A record can have a longer one. */
const NAME_BYTES = 255
const EXTENSION = /\.[^.]{1,16}$/u

// The engine of the server has no `TextEncoder`
function utf8Bytes(character: string): number {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x80) return 1
    if (code < 0x800) return 2
    return code < 0x10000 ? 3 : 4
}

const sizeOf = (text: string): number =>
    Array.from(text, utf8Bytes).reduce((sum, bytes) => sum + bytes, 0)

/** Cuts a long name before its extension, because the extension tells a system how to open the file. */
function shortName(name: string): string {
    if (sizeOf(name) <= NAME_BYTES) return name
    const extension = EXTENSION.exec(name)?.[0] ?? ''
    let free = NAME_BYTES - sizeOf(extension)
    let start = ''
    for (const character of name) {
        free -= utf8Bytes(character)
        if (free < 0) break
        start += character
    }
    return start + extension
}

/** The header `Content-Disposition` (RFC 6266). No name can end its text and add a parameter or a header. */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
    const short = shortName(fileName.replace(REMOVED, '').replace(/[/\\]/g, '_'))
    // A person cannot see a name of only spaces, and some systems refuse it
    const name = short.trim() === '' ? 'file' : short
    // For an old client: only characters that need no quoting. A `%` would be decoded by some of them.
    const ascii = name.replace(/[^A-Za-z0-9 ._-]/gu, '_')
    // `encodeURIComponent` keeps these, and RFC 8187 does not permit them
    const encoded = encodeURIComponent(name).replace(
        /[!'()*]/g,
        character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
    return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
