// Control characters, half of a surrogate pair (`encodeURIComponent` throws on it), and the characters that change the
// direction of a text: with one of them, `invoice<U+202E>fdp.exe` shows as `invoiceexe.pdf`
const REMOVED = /[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu

/** The header `Content-Disposition` (RFC 6266). No name can end its text and add a parameter or a header. */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
    const name = fileName.replace(REMOVED, '').replace(/[/\\]/g, '_') || 'file'
    // For an old client: only characters that need no quoting. A `%` would be decoded by some of them.
    const ascii = name.replace(/[^A-Za-z0-9 ._-]/gu, '_')
    // `encodeURIComponent` keeps these, and RFC 8187 does not permit them
    const encoded = encodeURIComponent(name).replace(
        /[!'()*]/g,
        character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
    return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
