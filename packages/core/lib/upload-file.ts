import { FerrobaseError } from '@ferrobase/client'
import type { Db } from '@tinycld/core/lib/data'
import { isRecord, sessionEnded } from '@tinycld/core/lib/errors'
import {
    isUnreachedStatus,
    retryAfterMs,
    type ServerRequest,
    ServerUnreachableError,
    wait,
} from '@tinycld/core/lib/server-fetch'
import type { UploadedFile, UploadFile, UploadProgress } from '@tinycld/core/lib/upload-file-types'
import { uploadBody } from '@tinycld/core/lib/upload-source'

export type { UploadedFile, UploadFile, UploadProgress } from '@tinycld/core/lib/upload-file-types'
export {
    uploadFileFromLocalUri,
    uploadFileFromUri,
    uploadFileUri,
} from '@tinycld/core/lib/upload-source'

export interface UploadOptions {
    /**
     * The last call has two equal numbers. A second try after a refusal starts again at 0. On native there is only the
     * last call (G20).
     */
    onProgress?: UploadProgress
    /** An abort ends the upload, and it rejects with an `AbortError`. */
    signal?: AbortSignal
}

/** The files of one signed-in user. After a change of the user each call rejects with the code `other_user`. */
export interface Files {
    /**
     * Stores a file with no record. The server deletes it after a day when no record has its id in a `file` field.
     *
     * It rejects with a `FerrobaseError` whose message is a text for the user: `too_large`, `no_space`,
     * `too_many_uploads`, `file_unreadable` and the other codes of the server. With no answer of the server it rejects
     * with a `ServerUnreachableError`.
     *
     * On native the full file is in memory until G20, so send more than one file one after the other. Android refuses a
     * file over 50 MB with `too_large`.
     */
    uploadFile(file: UploadFile, options?: UploadOptions): Promise<UploadedFile>
    /**
     * A URL that gives the file with no sign-in, for an image or a download. It works for a limited time, one hour if the
     * server has no other setting, and each call gives another URL. A person who has it can read the file, also after a
     * sign-out: never put it in the log, in a store that stays on the device, or in a record. It rejects with
     * `not_found` when the user may not read the file.
     */
    fileUrl(id: string): Promise<string>
}

/** For code that is not a component. A component uses `useFiles()`. */
export const filesOf = (db: Db): Files => ({
    uploadFile: (file, { onProgress, signal } = {}) =>
        whileOpen(db, signal, cut => upload(db, file, progressOf(file, onProgress), cut)),
    fileUrl: id => whileOpen(db, undefined, cut => signedUrl(db, id, cut)),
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
    const cancel = () => controller.abort(signal?.reason)
    const close = () => controller.abort()
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel)
    db.closed.addEventListener('abort', close)
    try {
        const result = await work(controller.signal)
        if (!db.isClosed) return result
    } catch (error) {
        if (!db.isClosed) throw error
        throw sessionEnded(error)
    } finally {
        signal?.removeEventListener('abort', cancel)
        db.closed.removeEventListener('abort', close)
    }
    throw sessionEnded()
}

const MAX_TRIES = 5

async function upload(
    db: Db,
    file: UploadFile,
    progress: ReturnType<typeof progressOf>,
    signal: AbortSignal
): Promise<UploadedFile> {
    const headers = {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(fittingName(file.name)),
    }
    for (let tries = 1; ; tries++) {
        if (signal.aborted) throw abortErrorOf(signal)
        const response = await sendUpload(db, {
            method: 'POST',
            headers,
            body: await readable(file),
            signal,
            // A refused upload leaves no file, and `UploadFile` is never a stream
            repeatable: true,
            onUploadProgress: progress.report,
        })
        if (response.ok) {
            const uploaded = uploadedFileOf(await response.json())
            progress.end()
            return uploaded
        }
        const error = await refusalOf(response)
        const isBusy = error instanceof FerrobaseError && error.code === 'too_many_uploads'
        if (!isBusy || tries === MAX_TRIES) throw error
        await wait(retryAfterMs(response.headers.get('Retry-After')), signal)
    }
}

/**
 * The server closes the connection soon after it refused a file that is too large. The device can then lose the refusal
 * while it still sends, and the error looks like a server that is down. One small request tells the two apart.
 */
async function sendUpload(db: Db, request: ServerRequest): Promise<Response> {
    try {
        return await db.fetch('/api/files', request)
    } catch (error) {
        if (!(error instanceof ServerUnreachableError)) throw error
        const { signal } = request
        const probe = await db.fetch('/api/auth/me', { signal }).catch(() => null)
        if (probe === null || isUnreachedStatus(probe.status)) throw error
        const text = 'The upload stopped before its end. The file can be too large for the server.'
        throw Object.assign(new FerrobaseError('upload_cut', text), { cause: error })
    }
}

async function readable(file: UploadFile): Promise<BodyInit> {
    try {
        return await uploadBody(file)
    } catch (error) {
        // The device can have a limit of its own
        if (error instanceof FerrobaseError) throw error
        // With no cause: its text can have the path of the file
        throw new FerrobaseError('file_unreadable', 'This file cannot be read. Select it again.')
    }
}

/** Calls `onProgress` for the end one time only: the last event of a request can already have told it. */
function progressOf({ size }: UploadFile, onProgress: UploadProgress | undefined) {
    if (onProgress === undefined) return { report: undefined, end: () => {} }
    let isAtEnd = false
    const report: UploadProgress = (sent, total) => {
        isAtEnd = sent === total
        onProgress(sent, total)
    }
    const end = () => {
        if (!isAtEnd) onProgress(size, size)
    }
    return { report, end }
}

// React Native gives no reason to a signal
const abortErrorOf = ({ reason }: AbortSignal): unknown =>
    reason ?? Object.assign(new Error('The upload was cancelled'), { name: 'AbortError' })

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
    return characters.join('') + extension || 'file'
}

function uploadedFileOf(answer: unknown): UploadedFile {
    if (isRecord(answer)) {
        const { id, size, type, name } = answer
        const hasTexts = typeof id === 'string' && typeof type === 'string'
        if (hasTexts && typeof name === 'string' && typeof size === 'number') {
            return { id, size, type, name }
        }
    }
    throw new FerrobaseError('server_error', 'The server gave no usable answer.')
}

// The texts of the server for these are for a developer
const TEXTS: Record<string, string> = {
    no_space: 'The server has no space left for this file.',
    too_many_uploads: 'Too many uploads run at this time. Try again later.',
    upload_idle: 'The upload stopped before its end. Try again.',
    upload_cut: 'The upload stopped before its end. Try again.',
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

async function signedUrl(db: Db, id: string, signal: AbortSignal): Promise<string> {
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
    // The server writes its public address. This device can have reached it at another one, and the signature is only for
    // the file and the time.
    return db.url + url.slice(url.indexOf('/api/files/'))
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
