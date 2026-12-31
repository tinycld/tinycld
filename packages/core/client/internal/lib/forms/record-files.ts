// The files of a record of a form host: the upload of picked files, and what a write of a file field changes. A file is
// uploaded first. Then one `atomic` inserts its row and writes the value of the field, so a failure in the middle keeps
// the record as it was. The row has the id of the file, so a second try writes no second row.
import { FerrobaseError } from '@ferrobase/client'
import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import type { Files } from '@tinycld/core/client/lib/upload-file'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { acceptProblem, matchesAccept } from '@tinycld/core/shared/internal/lib/web-forms/accept'
import {
    EMPTY_FILE_TEXT,
    wrongTypeText,
} from '@tinycld/core/shared/internal/lib/web-forms/file-limits'

/** An uploaded file. Its id is that of its row too. */
export interface SentFile {
    id: string
    name: string
    size: number
}

/** The files that are on the server already. The caller keeps it until the record has them. */
export type SentCache = Map<PickedFile, SentFile>

interface SendOptions {
    accept: string[]
    signal: AbortSignal
    cache: SentCache
    /** The part of all the bytes that went out, 0 to 1. On native there is only the end of each file (G20). */
    onProgress?: (part: number) => void
    /**
     * Gets each file that no second try can send, and the upload goes on with the others. With none, such a file ends
     * the upload as any failure does.
     */
    onRefused?: (file: PickedFile, error: unknown) => void
}

/** The field or the server does not take this file, however often it is sent. */
const isRefusal = (error: unknown) =>
    error instanceof UserError ||
    (error instanceof FerrobaseError && ['too_large', 'file_unreadable'].includes(error.code))

/** Before the upload: what the field cannot take must not go out. The server limits the size. */
function refuseBefore({ name, type, size }: PickedFile, accept: string[]) {
    if (size === 0) throw new UserError(EMPTY_FILE_TEXT)
    if (!matchesAccept(accept, name, type)) throw new UserError(wrongTypeText(name))
}

/** Uploads each file that is not on the server yet. It ends when all uploads ended, so that a second try knows them. */
export async function sendFiles(
    files: Pick<Files, 'uploadFile'>,
    picked: PickedFile[],
    { accept, signal, cache, onProgress = () => {}, onRefused }: SendOptions
): Promise<SentFile[]> {
    const refuse = (file: PickedFile, error: unknown) => {
        if (!onRefused || !isRefusal(error)) throw error
        onRefused(file, error)
    }
    const able = picked.filter(file => {
        try {
            refuseBefore(file, accept)
            return true
        } catch (error) {
            refuse(file, error)
            return false
        }
    })
    const total = able.reduce((sum, file) => sum + file.size, 0)
    const bytes = new Map(able.map(file => [file, cache.has(file) ? file.size : 0]))
    const report = () => {
        const done = [...bytes.values()].reduce((sum, value) => sum + value, 0)
        if (total > 0) onProgress(Math.min(1, done / total))
    }
    const send = async (file: PickedFile): Promise<SentFile> => {
        const held = cache.get(file)
        if (held) return held
        const stored = await files.uploadFile(file.file, {
            signal,
            onProgress: (sent, all) => {
                bytes.set(file, (sent / Math.max(all, 1)) * file.size)
                report()
            },
        })
        // As the server of a web form does: the type that the server found in the bytes counts, also for a claimed SVG.
        // A refused file has no record, so the server deletes it after a day
        const upload = { name: file.name, claimed: file.type, found: stored.type }
        if (acceptProblem(accept, upload)) throw new UserError(wrongTypeText(file.name))
        const sentFile = { id: stored.id, name: file.name, size: stored.size }
        cache.set(file, sentFile)
        return sentFile
    }
    const sendAble = (file: PickedFile) =>
        send(file).catch(error => {
            refuse(file, error)
            return null
        })
    const results = await Promise.allSettled(able.map(sendAble))
    const failed = results.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
    return results.flatMap(result =>
        result.status === 'fulfilled' && result.value ? [result.value] : []
    )
}

interface FileChange {
    sent?: SentFile[]
    removed?: string[]
    multiple: boolean
}

export interface FileWrites {
    insert: SentFile[]
    remove: string[]
    /** The value of the field after the write. */
    ids: string[]
}

/** What a write does, against the rows that the server has for the field. A second run of a done write does nothing. */
export function planFileWrites(
    stored: string[],
    { sent = [], removed = [], multiple }: FileChange
): FileWrites {
    const insert = sent.filter(file => !stored.includes(file.id))
    const replaced =
        multiple || sent.length === 0 ? [] : stored.filter(id => !sent.some(f => f.id === id))
    const remove = [...new Set([...replaced, ...stored.filter(id => removed.includes(id))])]
    const ids = [...stored.filter(id => !remove.includes(id)), ...insert.map(file => file.id)]
    return { insert, remove, ids }
}
