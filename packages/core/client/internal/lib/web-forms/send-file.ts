// One file of a visitor. Not `uploadFile`: that one needs a session.
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import {
    checkUploadSize,
    uploadBody,
    uploadTimeLimit,
} from '@tinycld/core/client/internal/lib/upload-source'
import {
    FormRefusal,
    formFetch,
    formRefusalOf,
} from '@tinycld/core/client/internal/lib/web-forms/form-fetch'
import { retryAfterMs, ServerUnreachableError, wait } from '@tinycld/core/client/lib/server-fetch'
import type { UploadFile, UploadProgress } from '@tinycld/core/client/lib/upload-file-types'

interface SendOptions {
    /** The key of the file field, where a refusal of this function shows. */
    field: string
    /** Web only (G20). */
    onProgress?: UploadProgress
    signal?: AbortSignal
}

/** The server takes a few uploads of one form at a time: a visitor who comes at a full moment waits for a place. */
const MAX_TRIES = 3

type Answer = { ticket: string } | { refusal: Error }

/** The server ends no body as too slow before this time. */
const SERVER_GRACE_MS = 30_000

const atField = (code: string, text: string, field: string) =>
    new FormRefusal(code, text, { [`answers.${field}`]: text })

/** The server ends a slow body with no text for the visitor. */
const tooSlow = (file: UploadFile, field: string) =>
    atField(
        'too_slow',
        `${file.name} is uploading too slowly. Try again on a better connection.`,
        field
    )

/** A connection that ends late says not why: the server ended a slow body, or the network or the server went away. */
const stopped = (file: UploadFile, field: string) =>
    atField(
        'upload_stopped',
        `The upload of ${file.name} stopped: the connection is too slow or was lost. Try again.`,
        field
    )

export async function sendFile(
    url: string,
    file: UploadFile,
    headers: Record<string, string>,
    { field, onProgress, signal = new AbortController().signal }: SendOptions
): Promise<{ ticket: string }> {
    checkUploadSize(file)
    const timeLimit = {
        ms: uploadTimeLimit(file.size),
        signal,
        errorAtLimit: () =>
            new FormRefusal('upload_timeout', 'The upload took too long. Try again.'),
    }
    const send = () =>
        withTimeLimit<Answer>(timeLimit, async (cut, restart) => {
            const body = await uploadBody(file, cut)
            const start = Date.now()
            let response: Response
            try {
                response = await formFetch(url, {
                    method: 'POST',
                    headers: {
                        ...headers,
                        'content-type': file.type || 'application/octet-stream',
                        'x-file-name': encodeURIComponent(file.name),
                    },
                    body,
                    signal: cut,
                    onUploadProgress:
                        onProgress &&
                        ((sent, total) => {
                            restart()
                            onProgress(sent, total)
                        }),
                })
            } catch (error) {
                // A browser that still sends when the server answers can see only the end of the connection
                const isLate =
                    error instanceof ServerUnreachableError && Date.now() - start >= SERVER_GRACE_MS
                if (isLate) return { refusal: stopped(file, field) }
                throw error
            }
            // The answer of the server for a body that was too slow
            if (response.status === 408) return { refusal: tooSlow(file, field) }
            if (!response.ok) return { refusal: await formRefusalOf(response) }
            const { ticket } = (await response.json()) as { ticket: string }
            return { ticket }
        })
    for (let tries = 1; ; tries++) {
        const answer = await send()
        if ('ticket' in answer) return answer
        const { refusal } = answer
        const isBusy = refusal instanceof FormRefusal && refusal.code === 'busy'
        if (!isBusy || tries === MAX_TRIES) throw refusal
        await wait(retryAfterMs(refusal.retryAfter), signal)
        // Not `throwIfAborted`: React Native does not have it
        if (signal.aborted) throw signal.reason
    }
}
