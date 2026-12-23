import { FerrobaseError } from '@ferrobase/client'
import { REQUEST_TIMEOUT_MS } from '@ferrobase/client/auth'
import { type RestartLimit, withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { exceededLimit } from '@tinycld/core/client/internal/lib/upload-limit'
import {
    checkUploadSize,
    MAX_PARALLEL_UPLOADS,
    uploadBody,
    uploadTimeLimit,
} from '@tinycld/core/client/internal/lib/upload-source'
import type { Db } from '@tinycld/core/client/lib/data'
import { isRecord, sessionEnded } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import {
    isUnreachedStatus,
    retryAfterMs,
    type ServerRequest,
    ServerUnreachableError,
    wait,
} from '@tinycld/core/client/lib/server-fetch'
import type {
    UploadedFile,
    UploadFile,
    UploadProgress,
} from '@tinycld/core/client/lib/upload-file-types'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'

export {
    uploadFileFromLocalUri,
    uploadFileFromUri,
    uploadFileUri,
} from '@tinycld/core/client/internal/lib/upload-source'
export type {
    UploadedFile,
    UploadFile,
    UploadProgress,
} from '@tinycld/core/client/lib/upload-file-types'

export interface UploadOptions {
    /**
     * The last call has two equal numbers. A second try after a refusal starts again at 0. On native there is only the
     * last call (G20).
     */
    onProgress?: UploadProgress
    /**
     * An abort ends the upload, also while it waits. It rejects with the reason of the signal, which is an `AbortError`
     * when the caller gave none: a mutation shows nothing for it.
     */
    signal?: AbortSignal
}

export interface FileUrl {
    url: string
    /**
     * The time in ms at which the server stops to give the file for this URL. Null for a file in a field that is
     * `public`: its URL has no end, and works for everyone who has it.
     */
    expiresAt: number | null
}

/** The files of one signed-in user. After a change of the user each call rejects with the code `other_user`. */
export interface Files {
    /**
     * Stores a file with no record. The server deletes it after a day when no record has its id in a `file` field.
     *
     * It rejects with a `FerrobaseError` whose message is a text for the user: `too_large`, `no_space`,
     * `too_many_uploads`, `file_unreadable` and the other codes of the server. When the server cannot be reached it
     * rejects with a `ServerUnreachableError`.
     *
     * A try that takes too long ends with `upload_timeout`, so that it does not stop the uploads that wait. On native
     * that is after 2 minutes and 32 s for each MB. On web it is after 2 minutes with no progress, or, when all bytes
     * left the device, after 5 minutes and 1 s for each MB.
     *
     * The caller can start many at once: the app sends 4 at a time on web and 1 on native, and the others wait. On
     * native the full file is in memory until G20, so a file over 50 MB on Android and over 200 MB on iOS gives
     * `too_large` at once. On web only the server has a limit. The app asks the server for it one time for each sign-in,
     * so a file over it also gives `too_large` before a byte goes out.
     */
    uploadFile(file: UploadFile, options?: UploadOptions): Promise<UploadedFile>
    /**
     * A URL that gives the file with no sign-in, for an image or a download. It works until `expiresAt`, one hour if the
     * server has no other setting, so a cache must not keep it longer. Each call gives another URL. A person who has it
     * can read the file, also after a sign-out: never put it in the log, in a store that stays on the device, or in a
     * record. It rejects with `not_found` when the user may not read the file.
     */
    fileUrl(id: string): Promise<FileUrl>
}

/** For code that is not a component. A component uses `useFiles()`. */
export const filesOf = (db: Db): Files => ({
    uploadFile: (file, { onProgress, signal } = {}) =>
        whileOpen(db, signal, cut => upload(db, file, progressOf(file, onProgress), cut)),
    fileUrl: id =>
        whileOpen(db, undefined, signal =>
            withTimeLimit(forSmallRequest(signal), cut => signedUrl(db, id, cut))
        ),
})

/**
 * Runs `work` with a signal that aborts when the caller cancels, and also in the call that closes `db`. After that the
 * result is for nobody: it can be the URL of a file of the old user.
 */
async function whileOpen<T>(
    db: Db,
    signal: AbortSignal | undefined,
    work: (cut: AbortSignal) => Promise<T>
): Promise<T> {
    if (db.isClosed) throw sessionEnded()
    const controller = new AbortController()
    const cut = () => controller.abort()
    if (signal?.aborted) cut()
    signal?.addEventListener('abort', cut)
    db.closed.addEventListener('abort', cut)
    try {
        const result = await work(controller.signal)
        if (!db.isClosed) return result
    } catch (error) {
        if (db.isClosed) throw sessionEnded(error)
        // Each step of `work` ends in its own way at an abort
        if (signal?.aborted) throw signal.reason
        throw error
    } finally {
        signal?.removeEventListener('abort', cut)
        db.closed.removeEventListener('abort', cut)
    }
    throw sessionEnded()
}

/**
 * One for the app, not one for each `Db`: the memory is the one of the device, and the uploads of the user before still
 * end when the next one signs in. They cannot hold a place for long, because the close of their `Db` cuts them.
 */
const inTurn = createWorkQueue(MAX_PARALLEL_UPLOADS)

// Between two tries is a wait. Each one is up to 4 requests when the server is read-only, and each of these can go out
// again with a new token: 40 at most.
const MAX_TRIES = 5

/**
 * The time for the answer after the last byte: the server then stores the file, and nothing shows how far it is. 5 minutes,
 * and the size at 1 MB in a second, as on a slow store: 28 hours for 100 GB.
 */
const storeLimit = (size: number) => 5 * 60 * 1000 + size / ((1024 * 1024) / 1000)

/** For a small request, whose `fetch` has no limit: the limit of Ferrobase for a renewal of the token, and once more. */
const MAX_SMALL_REQUEST_MS = 2 * REQUEST_TIMEOUT_MS

const forSmallRequest = (signal: AbortSignal) => ({
    ms: MAX_SMALL_REQUEST_MS,
    signal,
    errorAtLimit: () => new ServerUnreachableError('The server gave no answer in time'),
})

async function upload(
    db: Db,
    file: UploadFile,
    progress: ReturnType<typeof progressOf>,
    signal: AbortSignal
): Promise<UploadedFile> {
    checkUploadSize(file)
    const exceeded = await exceededLimit(db, file.size, signal)
    if (exceeded !== null) throw new FerrobaseError('too_large', tooLargeText(exceeded))
    const headers = {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(fittingName(file.name)),
    }
    async function readAndSend(cut: AbortSignal, restart: RestartLimit): Promise<Answer> {
        const onUploadProgress: UploadProgress = (sent, total) => {
            if (sent < total) restart()
            else restart(storeLimit(file.size))
            progress.report(sent, total)
        }
        const response = await sendUpload(db, {
            method: 'POST',
            headers,
            body: await readable(file, cut),
            signal: cut,
            // A refused upload leaves no file, and `UploadFile` is never a stream
            repeatable: true,
            onUploadProgress,
        })
        if (response.ok) return { uploaded: uploadedFileOf(await response.json()) }
        const refusal = await refusalOf(response)
        return { refusal, retryAfter: response.headers.get('Retry-After') }
    }
    const timeLimit = {
        ms: uploadTimeLimit(file.size),
        signal,
        errorAtLimit: () => new FerrobaseError('upload_timeout', TEXTS.upload_timeout),
    }
    for (let tries = 1; ; tries++) {
        // The wait after a refusal is outside: it needs no memory, so another file can go
        const answer = await inTurn(signal, () => withTimeLimit(timeLimit, readAndSend))
        if ('uploaded' in answer) {
            progress.end()
            return answer.uploaded
        }
        const { refusal, retryAfter } = answer
        const isBusy = refusal instanceof FerrobaseError && refusal.code === 'too_many_uploads'
        if (!isBusy || tries === MAX_TRIES) throw refusal
        await wait(retryAfterMs(retryAfter), signal)
    }
}

type Answer = { uploaded: UploadedFile } | { refusal: Error; retryAfter: string | null }

/**
 * After a refusal the server still reads the body, but only for 20 s, or 5 s with no data. Then it closes the
 * connection. A proxy can close it at once. A device that still sends then loses the refusal, and the error looks like a
 * server that is down. One small request tells the two apart.
 */
async function sendUpload(
    db: Db,
    request: ServerRequest & { signal: AbortSignal }
): Promise<Response> {
    try {
        return await db.fetch('/api/files', request)
    } catch (error) {
        if (!(error instanceof ServerUnreachableError)) throw error
        const probe = await withTimeLimit(forSmallRequest(request.signal), signal =>
            db.fetch('/api/auth/me', { signal, isRepeatOfFailure: true })
        ).catch(() => null)
        if (probe === null || isUnreachedStatus(probe.status)) throw error
        throw Object.assign(new FerrobaseError('upload_cut', TEXTS.upload_cut), { cause: error })
    }
}

async function readable(file: UploadFile, signal: AbortSignal): Promise<BodyInit> {
    try {
        return await uploadBody(file, signal)
    } catch {
        // With no cause: its text can have the path of the file
        throw new FerrobaseError('file_unreadable', 'This file cannot be read. Select it again.')
    }
}

/** Calls `onProgress` for the end one time only: the last event of a request can already have told it. */
function progressOf({ size }: UploadFile, onProgress: UploadProgress = () => {}) {
    let isAtEnd = false
    let hasFailed = false
    // A defect of the caller must not make a stored file look like a failed upload
    const report: UploadProgress = (sent, total) => {
        isAtEnd = sent === total
        try {
            onProgress(sent, total)
        } catch (error) {
            // One line, not one for each step
            if (!hasFailed) log.error('core.upload.progress', error)
            hasFailed = true
        }
    }
    const end = () => {
        if (!isAtEnd) report(size, size)
    }
    return { report, end }
}

const MAX_NAME_BYTES = 255
const MAX_EXTENSION = 16

const byteLength = (text: string) => new TextEncoder().encode(text).length

/** A character for a file name. `Array.from` gives a half of a surrogate pair only when the other half is missing. */
function safeCharacter(character: string): string {
    const code = character.codePointAt(0) ?? 0
    const isControl = code < 0x20 || code === 0x7f
    const isHalf = code >= 0xd800 && code <= 0xdfff
    return isControl || isHalf || character === '/' || character === '\\' ? '_' : character
}

/** `name` with no path, and short enough for the server, which refuses all other names. The extension stays. */
function fittingName(name: string): string {
    const characters = Array.from(name, safeCharacter)
    const dot = characters.lastIndexOf('.')
    const hasExtension = dot > 0 && characters.length - dot <= MAX_EXTENSION
    const extension = hasExtension ? characters.splice(dot).join('') : ''
    while (byteLength(characters.join('') + extension) > MAX_NAME_BYTES) characters.pop()
    const fitting = characters.join('') + extension
    // The two names with dots are directories
    return ['', '.', '..'].includes(fitting) ? 'file' : fitting
}

function uploadedFileOf(answer: unknown): UploadedFile {
    if (isRecord(answer)) {
        const { id, size, type, name } = answer
        const hasTexts = typeof id === 'string' && typeof type === 'string'
        if (hasTexts && typeof name === 'string' && typeof size === 'number') {
            return { id, size, type, name }
        }
    }
    throw noUsableAnswer()
}

const noUsableAnswer = () => new FerrobaseError('server_error', 'The server gave no usable answer.')

// The texts of the server for these are for a developer
const TEXTS: Record<string, string> = {
    no_space: 'The server has no space left for this file.',
    too_many_uploads: 'Too many uploads run at this time. Try again later.',
    upload_idle: 'The upload stopped before its end. Try again.',
    upload_cut: 'The upload stopped before its end. Try again, or select a smaller file.',
    upload_timeout: 'The upload took too long and was stopped. Try again on a faster network.',
}

function tooLargeText(limit: unknown): string {
    if (typeof limit !== 'number') return 'This file is too large.'
    const megabytes = Math.floor((limit / 1024 / 1024) * 10) / 10
    return `This file is too large. The limit is ${megabytes} MB.`
}

async function refusalOf(response: Response): Promise<Error> {
    const { status } = response
    if (isUnreachedStatus(status)) return new ServerUnreachableError(`status ${status}`)
    const answer: unknown = await response.json().catch(() => null)
    const error = isRecord(answer) && isRecord(answer.error) ? answer.error : {}
    // A proxy in front of the server can have a limit of its own, and its answer is a page
    if (error.code === 'too_large' || status === 413) {
        return new FerrobaseError('too_large', tooLargeText(error.limit))
    }
    const code = typeof error.code === 'string' ? error.code : 'server_error'
    const message = typeof error.message === 'string' ? error.message : 'The server refused this.'
    return new FerrobaseError(code, TEXTS[code] ?? message)
}

async function signedUrl(db: Db, id: string, signal: AbortSignal): Promise<FileUrl> {
    const response = await db.fetch('/api/files/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
        signal,
        repeatable: true,
    })
    if (!response.ok) throw await refusalOf(response)
    const answer: unknown = await response.json()
    const url = isRecord(answer) && isRecord(answer.urls) ? answer.urls[id] : undefined
    if (typeof url !== 'string') {
        throw new FerrobaseError('not_found', 'This file is not available.')
    }
    // The answer has one `expiresAt` for all its URLs. The URL of a public file has no signature, and it does not end.
    const hasEnd = /[?&]exp=/.test(url)
    const end = isRecord(answer) ? answer.expiresAt : undefined
    if (hasEnd && typeof end !== 'number') throw noUsableAnswer()
    return {
        // The server writes its public address. This device can have reached it at another one, and the signature is only
        // for the file and the time.
        url: db.url + url.slice(url.indexOf('/api/files/')),
        expiresAt: hasEnd && typeof end === 'number' ? end : null,
    }
}

/**
 * Calls `write` at most one time in `intervalMs`, and always for the first and the last step. With each step of a large
 * file, the screen would render too often. Without the last one, a bar would stop before its end.
 */
export function throttleProgress(write: UploadProgress, intervalMs = 60): UploadProgress {
    let lastAt: number | null = null
    return (sent, total) => {
        const now = Date.now()
        const isLast = total > 0 && sent >= total
        if (!isLast && lastAt !== null && now - lastAt < intervalMs) return
        lastAt = now
        write(sent, total)
    }
}
