// It imports nothing: the build of a schema refuses each import text that begins with `@tinycld/`.

/** What a document can embed. No SVG, which can hold a script. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type LogoType = (typeof LOGO_TYPES)[number]
export const LOGO_MAX_BYTES = 2 * 1024 * 1024

/** The start of a file of each type, one character for each byte. A dot is any byte: a WebP file has its size there. */
const SIGNATURES: Record<LogoType, string> = {
    'image/png': '\x89PNG\r\n\x1a\n',
    'image/jpeg': '\xff\xd8\xff',
    'image/webp': 'RIFF....WEBP',
}

/** The type of a logo by its first bytes, or null when they are of no logo. */
export function logoTypeOf(bytes: Uint8Array): LogoType | null {
    const starts = (signature: string) =>
        [...signature].every((byte, at) => byte === '.' || byte.charCodeAt(0) === bytes[at])
    return LOGO_TYPES.find(type => starts(SIGNATURES[type])) ?? null
}
