import type { files } from 'ferrobase:server'
import { contentDisposition } from '@tinycld/core/server/internal/sharing/content-disposition'
import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'

// Each type by its full name. A prefix such as `image/` also permits SVG, which can hold a script, and types that nobody
// here knows. The names are those that the server finds in the first bytes, and the ones that browsers send.
const INLINE_TYPES = new Set([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'audio/aac',
    'audio/flac',
    'audio/x-flac',
    'audio/m4a',
    'audio/x-m4a',
    'audio/mp4',
    'audio/mpeg',
    'audio/ogg',
    'audio/opus',
    'audio/wav',
    'audio/x-wav',
    'audio/webm',
    'video/mp4',
    'video/x-m4v',
    'video/ogg',
    'video/quicktime',
    'video/webm',
])

interface SharedFileOptions {
    /** Shows the file in the browser, when its type is one that is safe to show. Each other file is a download. */
    inline: boolean
    /** The name of the shared record. Without it, the download has the name that the file had at its upload. */
    name?: string
    request: Request
}

/**
 * Answers a public route with a stored file. It checks no access: call `checkShareFile` first, which gives the file, and
 * take `inline` from its `use`. An element such as `<video src>` or `<img>` cannot send the header of the session, so the
 * address has a ticket of `signShareFiles`. No other token goes into a URL: a URL gets into logs and into the history of
 * the browser.
 *
 * Register the route with `{ public: true, stream: true }`. The time limit of a call goes on until the last byte is out:
 * 10 s for a normal route, and 10 min for a route with `stream`. A longer download is cut. The answer has no length,
 * because Ferrobase lets no route set `Content-Length`: a browser shows no progress, but it sees that a download was cut.
 */
export async function sharedFileResponse(
    own: { files: typeof files },
    fileId: string,
    { inline, name, request }: SharedFileOptions
): Promise<Response> {
    const { file, body } = await own.files.get(fileId).catch((error: unknown) => {
        const isMissing = error instanceof Error && 'code' in error && error.code === 'not_found'
        throw isMissing ? new ShareLinkError('link_not_found') : error
    })
    const kind = inline && INLINE_TYPES.has(file.type) ? 'inline' : 'attachment'
    return new Response(request.method === 'HEAD' ? await withoutBytes(body) : body, {
        headers: {
            'Content-Type': file.type,
            'Content-Disposition': contentDisposition(kind, name || file.name),
            // The link can end at each moment, so no cache keeps the file
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            // A file that a browser opens as a page has no access to the app
            'Content-Security-Policy': 'sandbox',
            'Referrer-Policy': 'no-referrer',
            // No page of another site can show the file with a copied address. The web app has the origin of its server
            'Cross-Origin-Resource-Policy': 'same-origin',
        },
    })
}

/**
 * The body of an answer to HEAD. The server sends no body, and a stream that still has bytes then leaves an error in the
 * log. It is an empty stream and not null, because null gives `Content-Length: 0`, which is wrong for the file.
 */
async function withoutBytes(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
    await body.cancel()
    return new ReadableStream({ start: controller => controller.close() })
}
