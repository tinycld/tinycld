import type { UploadProgress } from '@tinycld/core/client/lib/upload-file-types'

interface ProgressRequest extends RequestInit {
    onUploadProgress?: UploadProgress
}

/**
 * The `fetch` of the session. A request with `onUploadProgress` and a blob goes out with `XMLHttpRequest`, because the
 * `fetch` of a browser does not tell how much of a body it sent. It is the `fetch` that `Auth` itself uses, so such a
 * request also gets its token from `Auth`, and never the token of another user.
 */
export const progressFetch: typeof fetch = (input, init?: ProgressRequest) => {
    if (init?.onUploadProgress === undefined || !(init.body instanceof Blob)) {
        return globalThis.fetch(input, init)
    }
    return sendWithProgress(String(input), init, init.body, init.onUploadProgress)
}

function sendWithProgress(
    url: string,
    { method = 'GET', headers, signal }: ProgressRequest,
    body: Blob,
    onUploadProgress: UploadProgress
): Promise<Response> {
    return new Promise((resolve, reject) => {
        const aborted = () =>
            reject(signal?.reason ?? new DOMException('The upload was cut', 'AbortError'))
        if (signal?.aborted) {
            aborted()
            return
        }
        const request = new XMLHttpRequest()
        request.open(method, url)
        new Headers(headers).forEach((value, name) => {
            request.setRequestHeader(name, value)
        })
        // A second send of the same upload starts again at 0
        request.upload.addEventListener('loadstart', () => onUploadProgress(0, body.size))
        request.upload.addEventListener('progress', ({ lengthComputable, loaded, total }) => {
            if (lengthComputable) onUploadProgress(loaded, total)
        })
        const cut = () => request.abort()
        signal?.addEventListener('abort', cut)
        request.addEventListener('load', () => resolve(responseOf(request)))
        request.addEventListener('error', () => reject(new TypeError('The request got no answer')))
        request.addEventListener('abort', aborted)
        request.addEventListener('loadend', () => signal?.removeEventListener('abort', cut))
        request.send(body)
    })
}

// `Response` refuses a body for these
const EMPTY_STATUSES = new Set([204, 205, 304])

function responseOf(request: XMLHttpRequest): Response {
    const headers = new Headers()
    for (const line of request.getAllResponseHeaders().split('\r\n')) {
        const colon = line.indexOf(':')
        if (colon > 0) headers.append(line.slice(0, colon), line.slice(colon + 1).trim())
    }
    const { status, responseText } = request
    return new Response(EMPTY_STATUSES.has(status) ? null : responseText, { status, headers })
}
