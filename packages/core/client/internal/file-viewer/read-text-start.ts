import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'

/** The bytes of a text that a preview shows. */
export const TEXT_BYTES = 100_000

/** The largest file that is read in full when its answer has no stream, as on native. */
const MAX_WHOLE_BYTES = 5_000_000

/**
 * The first part of a text file, as UTF-8. `isCut` is true when the file has more. It is null for a file that is too large
 * to read: the server knows no ranges, and the answer has no stream that can stop. `size` is the size of the file, if the
 * caller knows it.
 */
export async function readTextStart(
    ask: (init: { headers: Record<string, string> }) => Promise<Response>,
    size = 0
): Promise<{ text: string; isCut: boolean } | null> {
    const response = await ask({ headers: { Range: `bytes=0-${TEXT_BYTES - 1}` } })
    const range = response.headers.get('Content-Range') ?? ''
    // No range is in an empty file, so the server refuses each one
    if (response.status === 416 && range === 'bytes */0') return { text: '', isCut: false }
    // An address that ended is no defect: the viewer asks for a new one
    if (!response.ok) throw new QueryRefusal(`The file answered ${response.status}`)
    const isRange = response.status === 206
    const answerSize = Number(response.headers.get('Content-Length') ?? 0)
    const isTooLarge = Math.max(size, answerSize) > MAX_WHOLE_BYTES
    if (!response.body && !isRange && isTooLarge) return null
    const bytes = await firstBytes(response)
    const isCut = bytes.length > TEXT_BYTES || (isRange && hasMore(range, bytes.length))
    const shown = bytes.subarray(0, TEXT_BYTES)
    return { text: new TextDecoder().decode(isCut ? wholeCharacters(shown) : shown), isCut }
}

/** True when the file is larger than the `length` bytes of the range that came. */
function hasMore(range: string, length: number): boolean {
    const total = Number(range.split('/')[1])
    // `*` for a size that the server does not know. A full range then most probably has more after it.
    return Number.isNaN(total) ? length >= TEXT_BYTES : total > length
}

/** All bytes, or some more than `TEXT_BYTES` of a server that does not know ranges and sends the full file. */
async function firstBytes(response: Response): Promise<Uint8Array> {
    const reader = response.body?.getReader()
    if (reader === undefined) return new Uint8Array(await response.arrayBuffer())
    const chunks: Uint8Array[] = []
    let length = 0
    while (length <= TEXT_BYTES) {
        const { done, value } = await reader.read()
        if (done) return joined(chunks, length)
        chunks.push(value)
        length += value.length
    }
    // Without it, the rest of a large file still loads
    reader.cancel().catch(() => {})
    return joined(chunks, length)
}

function joined(chunks: Uint8Array[], length: number): Uint8Array {
    const bytes = new Uint8Array(length)
    let at = 0
    for (const chunk of chunks) {
        bytes.set(chunk, at)
        at += chunk.length
    }
    return bytes
}

function characterSize(first: number): number {
    if (first >= 0xf0) return 4
    if (first >= 0xe0) return 3
    return first >= 0xc0 ? 2 : 1
}

/**
 * Without the last character when the cut is inside it. By hand: not each engine of a phone has the `stream` option of
 * `TextDecoder`, which does the same.
 */
function wholeCharacters(bytes: Uint8Array): Uint8Array {
    let start = bytes.length - 1
    // A character has at most 3 bytes after its first one
    while (start > bytes.length - 4 && (bytes[start] & 0xc0) === 0x80) start -= 1
    const size = characterSize(bytes[start])
    return start + size > bytes.length ? bytes.subarray(0, start) : bytes
}
