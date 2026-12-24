// The requests of the public page of a form. A visitor has no account: no request takes the session of the app.
import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { isUnreachedStatus, ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import type { UploadProgress } from '@tinycld/core/client/lib/upload-file-types'
import { Platform } from 'react-native'

/** A refusal of a public route of a form. `errors` has a text for each field that is wrong. */
export class FormRefusal extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly errors: Record<string, string> = {},
        readonly retryAfter: string | null = null
    ) {
        super(message)
        this.name = 'FormRefusal'
    }
}

export async function formRefusalOf(response: Response): Promise<Error> {
    if (isUnreachedStatus(response.status)) {
        return new ServerUnreachableError(`status ${response.status}`)
    }
    const body: unknown = await response.json().catch(() => null)
    const error = isRecord(body) && isRecord(body.error) ? body.error : {}
    const code = typeof error.code === 'string' ? error.code : 'server_error'
    const message = typeof error.message === 'string' ? error.message : 'The server refused this.'
    const fields = isRecord(error.errors) ? Object.entries(error.errors) : []
    const texts = fields.filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    return new FormRefusal(
        code,
        message,
        Object.fromEntries(texts),
        response.headers.get('Retry-After')
    )
}

/** The address of a public route of the form of `token`. */
export function publicFormRoute(token: string, path = ''): string {
    const server = getResolvedAddress() ?? ''
    return `${server}/api/core/forms/public/${encodeURIComponent(token)}${path}`
}

/** A native app sends no `Origin`, and the server takes a write only with the one of its own page. */
function headersOf(url: string, headers: RequestInit['headers']): RequestInit['headers'] {
    if (Platform.OS === 'web') return headers
    return { ...Object.fromEntries(new Headers(headers)), origin: new URL(url).origin }
}

export async function formFetch(
    url: string,
    init: RequestInit & { onUploadProgress?: UploadProgress } = {}
): Promise<Response> {
    try {
        return await progressFetch(url, {
            ...init,
            headers: headersOf(url, init.headers),
            credentials: 'omit',
        })
    } catch (error) {
        if (init.signal?.aborted) throw error
        throw new ServerUnreachableError(error)
    }
}
