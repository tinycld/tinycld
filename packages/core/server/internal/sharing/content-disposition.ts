import { cleanFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'

/** The header `Content-Disposition` (RFC 6266). No name can end its text and add a parameter or a header. */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
    const short = cleanFileName(fileName.replace(/[/\\]/g, '_'))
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
