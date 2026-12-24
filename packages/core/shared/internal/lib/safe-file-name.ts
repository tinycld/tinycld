// The name of a file from outside, which can be any text.
import { utf8Bytes, utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'

// Control characters, half of a surrogate pair (`encodeURIComponent` throws on it), and the characters that change the
// direction of a text: with one of them, `invoice<U+202E>fdp.exe` shows as `invoiceexe.pdf`
const REMOVED = /[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu

/** The most bytes of a name on the usual file systems, and of the name of a stored file. A record can have a longer one. */
const NAME_BYTES = 255
const EXTENSION = /\.[^.]{1,16}$/u

/** Cuts a long name before its extension, because the extension tells a system how to open the file. */
function shortName(name: string): string {
    if (utf8Size(name) <= NAME_BYTES) return name
    const extension = EXTENSION.exec(name)?.[0] ?? ''
    let free = NAME_BYTES - utf8Size(extension)
    let start = ''
    // By character, so that no character is cut in two
    for (const character of name) {
        free -= utf8Bytes(character)
        if (free < 0) break
        start += character
    }
    return start + extension
}

/** `name` with no character of `REMOVED`, and with at most 255 bytes. It can still have a path. */
export const cleanFileName = (name: string): string => shortName(name.replace(REMOVED, ''))

/** The last part of a path, as `cleanFileName`. It names a file in each directory, and never leaves the directory. */
export function safeFileName(name: string): string {
    const base = (name.split(/[/\\]/).at(-1) ?? '').replace(REMOVED, '').trim()
    // A cut can leave a space at the end
    const short = shortName(base).trim()
    return ['', '.', '..'].includes(short) ? 'file' : short
}

/** False for a path, `.`, `..` and an empty name: `safeFileName` would give the name of another file, or a made one. */
export const namesOneFile = (name: string): boolean =>
    !/[/\\]/.test(name) && !['', '.', '..'].includes(name.replace(REMOVED, '').trim())
