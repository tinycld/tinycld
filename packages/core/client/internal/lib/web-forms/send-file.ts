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
import { retryAfterMs, wait } from '@tinycld/core/client/lib/server-fetch'
import type { UploadFile, UploadProgress } from '@tinycld/core/client/lib/upload-file-types'

interface SendOptions {
    /** Web only (G20). */
    onProgress?: UploadProgress
    signal?: AbortSignal
}

/** The server takes a few uploads of one form at a time: a visitor who comes at a full moment waits for a place. */
const MAX_TRIES = 3

type Answer = { ticket: string } | { refusal: Error }

export async function sendFile(
    url: string,
    file: UploadFile,
    headers: Record<string, string>,
    { onProgress, signal = new AbortController().signal }: SendOptions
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
            const response = await formFetch(url, {
                method: 'POST',
                headers: {
                    ...headers,
                    'content-type': file.type || 'application/octet-stream',
                    'x-file-name': encodeURIComponent(file.name),
                },
                body: await uploadBody(file, cut),
                signal: cut,
                onUploadProgress:
                    onProgress &&
                    ((sent, total) => {
                        restart()
                        onProgress(sent, total)
                    }),
            })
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
