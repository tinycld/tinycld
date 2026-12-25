import type { files } from 'ferrobase:server'

/** The parts of `ferrobase:server` that this module uses. */
interface FilesOfServer {
    files: Pick<typeof files, 'get'>
}

/**
 * The limits when the route gives none. They are for a call of 16 MiB whose route makes one text of the document, with up
 * to 100 KiB of other HTML. One character such as `€` makes that text two times as large in memory. More HTML or a larger
 * limit needs an answer in parts, or `routeMemoryMb`: the numbers are in "The images of a document as `data:`" in
 * `CONVERSION.md`.
 */
export const EMBED_LIMITS = {
    /** The largest image, in bytes of the file. */
    maxImageBytes: 512 * 1024,
    /** All images together, in bytes of the files. */
    maxTotalBytes: 512 * 1024,
    /** How many files are asked for. Not measured with files in a bucket. */
    maxImages: 100,
}

// G119 in `FERROBASE-GAPS.md`: an option `thumb` for `files.get` comes here
export type EmbedOptions = Partial<typeof EMBED_LIMITS>

/**
 * - `too_large`: the image is over the limit for one image or for all images, so it never fits.
 * - `over_total`: the images before it left no place for it.
 * - `not_an_image`: an SVG is also here.
 * - `missing`: no file has this id.
 */
export type NotEmbedded = 'too_large' | 'not_an_image' | 'missing' | 'over_total'

/** `data` is the text for `src`. */
export type EmbeddedImage = { data: string } | { reason: NotEmbedded }

/**
 * The start of a file of each type, one character for each byte. A dot is any byte: a WebP and an AVIF file have a size
 * there. No SVG: it can hold a script and addresses of other servers. An `<img>`, `HtmlSurface` and the print run and load
 * none of them, but the same text can go to a place with no such protection, for example inline in a page.
 */
const SIGNATURES = {
    'image/png': ['\x89PNG\r\n\x1a\n'],
    'image/jpeg': ['\xff\xd8\xff'],
    'image/gif': ['GIF87a', 'GIF89a'],
    'image/webp': ['RIFF....WEBP'],
    'image/avif': ['....ftypavif', '....ftypavis'],
}

/**
 * Gives the images of a document as `data:`, by the id of the file. It checks no access: give only ids that your route
 * proved as readable for the user. Never take an id from the text of the document without this proof.
 *
 *     const images = await embedImages({ files }, readableFileIds)
 *
 * The images come in the order of `readableFileIds`, so give the most important ones first.
 *
 * It throws for a limit that is not a whole number of 0 or more, for an id with a wrong form, and when the store of the
 * files fails. `missing` is only for a correct id with no file.
 */
export async function embedImages(
    own: FilesOfServer,
    readableFileIds: Iterable<string>,
    // Not a spread: an option that is `undefined` would then take a limit away
    {
        maxImageBytes = EMBED_LIMITS.maxImageBytes,
        maxTotalBytes = EMBED_LIMITS.maxTotalBytes,
        maxImages = EMBED_LIMITS.maxImages,
    }: EmbedOptions = {}
): Promise<Map<string, EmbeddedImage>> {
    checkLimits({ maxImageBytes, maxTotalBytes, maxImages })
    const most = Math.min(maxImageBytes, maxTotalBytes)
    const images = new Map<string, EmbeddedImage>()
    let left = maxTotalBytes
    // One after the other: only one image is in memory as bytes
    for (const id of new Set(readableFileIds)) {
        if (images.size >= maxImages) {
            images.set(id, { reason: 'over_total' })
            continue
        }
        const { image, size } = await embedImage(own, id, most, left)
        images.set(id, image)
        left -= size
    }
    return images
}

// A wrong number must not reach the comparisons: with NaN, each image is below the limit
function checkLimits(limits: Required<EmbedOptions>) {
    for (const [name, limit] of Object.entries(limits)) {
        if (!Number.isInteger(limit) || limit < 0) {
            throw new Error(`embedImages: ${name} must be a whole number of 0 or more`)
        }
    }
}

async function embedImage(
    own: FilesOfServer,
    id: string,
    most: number,
    left: number
): Promise<{ image: EmbeddedImage; size: number }> {
    const no = (reason: NotEmbedded) => ({ image: { reason }, size: 0 })
    // After a stopped read, `size` is only what came until then
    const reasonFor = (size: number) => (size > most ? 'too_large' : 'over_total')
    const stored = await own.files.get(id).catch((error: unknown) => {
        const isMissing = error instanceof Error && 'code' in error && error.code === 'not_found'
        if (isMissing) return null
        throw error
    })
    if (stored === null) return no('missing')
    const { file, body } = stored
    if (!Object.hasOwn(SIGNATURES, file.type)) {
        await body.cancel()
        return no('not_an_image')
    }
    const place = Math.min(most, left)
    if (file.size > place) {
        await body.cancel()
        return no(reasonFor(file.size))
    }
    const { bytes, size } = await readUpTo(place, body)
    if (bytes === null) return no(reasonFor(size))
    // For bytes that the server does not know, `file.type` is only what the upload said
    const type = typeOf(bytes)
    if (type === undefined) return no('not_an_image')
    return { image: { data: `data:${type};base64,${bytes.toBase64()}` }, size }
}

/** `bytes` is null when the body has more than `most`. The read then stops: the size of a stored file can be wrong. */
async function readUpTo(most: number, body: ReadableStream<Uint8Array>) {
    const parts: Uint8Array[] = []
    let size = 0
    // A return from the loop cancels the body
    for await (const part of body) {
        size += part.length
        if (size > most) return { bytes: null, size }
        parts.push(part)
    }
    const bytes = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
        bytes.set(part, at)
        at += part.length
    }
    return { bytes, size }
}

function typeOf(bytes: Uint8Array): string | undefined {
    const starts = (signature: string) =>
        [...signature].every((byte, at) => byte === '.' || byte.charCodeAt(0) === bytes[at])
    return Object.entries(SIGNATURES).find(([, signatures]) => signatures.some(starts))?.[0]
}
