// The save of a new record of a form host with its files. A file that was picked waits in the page: it has no row before
// the record is there. The save uploads the files first, and then writes the record and their rows in one `atomic`.
import { type FerrobaseCollection, FerrobaseError } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { Transaction } from '@tanstack/db'
import { useFileUploads } from '@tinycld/core/client/internal/lib/forms/file-uploads-store'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import {
    type SentCache,
    type SentFile,
    sendFiles,
} from '@tinycld/core/client/internal/lib/forms/record-files'
import {
    deleteFileRow,
    insertFileRow,
} from '@tinycld/core/client/internal/lib/forms/write-record-files'
import { withStoredRows } from '@tinycld/core/client/internal/lib/stored-row'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { atomic } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { UserError } from '@tinycld/core/client/lib/user-error'
import {
    type FileFieldDef,
    fileFieldsOf,
    fileIdsOf,
    fileValueOf,
} from '@tinycld/core/shared/internal/lib/forms/file-fields'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { useRef } from 'react'

export interface NewRecordWithFiles<V extends object> {
    /** The form of the record, which says which values are files. */
    definition: FormDefinition
    /** What `submit()` of `useFormCreate` gave. */
    split: SplitValues
    /** What the user can change in the form, as the record has it. `split` has the ids of the files. */
    values: (split: SplitValues) => V
    /** Inserts the record with this id, and the other rows that belong to it. It runs inside an `atomic`. */
    insert: (id: string, values: V) => void
    /** Writes `changed` to a record that the server has already, as `change` of `saveNewRecord`. In an `atomic` too. */
    change: (id: string, changed: Partial<V>) => void
}

interface PickedForField {
    field: FileFieldDef
    pendingId: string
}

const sectionOf = (split: SplitValues, { isColumn }: FileFieldDef) =>
    isColumn ? split.columns : split.fields

function pickedIn(host: FormHost, definition: FormDefinition, split: SplitValues) {
    return fileFieldsOf(host, definition).flatMap(field =>
        fileIdsOf(sectionOf(split, field)[field.key]).map(pendingId => ({ field, pendingId }))
    )
}

/** `split` with the id of each uploaded file in the place of its id in the page. */
function withSentIds(split: SplitValues, sent: (PickedForField & { file: SentFile })[]) {
    const out = { ...split, columns: { ...split.columns }, fields: { ...split.fields } }
    for (const { field } of sent) {
        const ids = sent.filter(s => s.field === field).map(s => s.file.id)
        sectionOf(out, field)[field.key] = fileValueOf(ids, field.multiple)
    }
    return out
}

/** Uploads the picked files, each with a progress of its own and one Cancel for all. */
function useSendPicked() {
    const { uploadFile } = useFiles()
    // The files that are on the server already, which a second Create does not send again
    const cache = useRef<SentCache>(new Map())

    const send = async (picked: PickedForField[]) => {
        const { start, change } = useFileUploads.getState()
        const controller = new AbortController()
        const sendOne = async ({ field, pendingId }: PickedForField) => {
            const file = usePendingFiles.getState().files[pendingId]
            if (!file) throw new UserError(`${field.label}: choose the file again.`)
            start(pendingId, {
                phase: 'uploading',
                part: 0,
                cancel: () => controller.abort(),
                picked: [file],
                sent: cache.current,
            })
            const [stored] = await sendFiles({ uploadFile }, [file], {
                accept: field.accept,
                signal: controller.signal,
                cache: cache.current,
                onProgress: part => change(pendingId, { part }),
            })
            change(pendingId, { phase: 'saving', part: 1 })
            return { field, pendingId, file: stored as SentFile }
        }
        const results = await Promise.allSettled(picked.map(sendOne))
        const failed = results.find(result => result.status === 'rejected')
        if (failed) throw failed.reason
        return results.flatMap(result => (result.status === 'fulfilled' ? result.value : []))
    }

    return {
        send,
        end: (picked: PickedForField[]) => {
            for (const { pendingId } of picked) useFileUploads.getState().end(pendingId)
        },
        forget: () => cache.current.clear(),
    }
}

/**
 * The save of a create form of a host with files, in the place of `saveNewRecord`, which it calls. Give it to the
 * `mutationFn` of the form:
 *
 *     const save = useSaveRecordWithFiles(host)
 *     mutationFn: (split: SplitValues) =>
 *         save(widgets, record, {
 *             definition: create.definition,
 *             split,
 *             values: ({ columns, fields }) => ({ name: String(columns.name), fields }),
 *             insert: (id, values) => void widgets.insert({ id, ...values }),
 *             change: (id, changed) => void widgets.update(id, draft => void Object.assign(draft, changed)),
 *         })
 */
export function useSaveRecordWithFiles(host: FormHost) {
    const ferrobase = useFerrobase()
    const { user } = useAuth()
    const uploads = useSendPicked()

    return async function save<C extends CollectionHandle, V extends object>(
        collection: FerrobaseCollection<C>,
        record: NewRecord,
        { definition, split, values, insert, change }: NewRecordWithFiles<V>
    ): Promise<void> {
        const { files } = host
        const rows = files && ferrobase.collectionByName(files.collection)
        const picked = pickedIn(host, definition, split)
        try {
            const sent = await uploads.send(picked)
            const next = values(withSentIds(split, sent))
            const fileKeys = new Set(fileFieldsOf(host, definition).map(field => field.key))

            /** The rows that the record must have after this write, against `stored`, those that the server has. */
            const writeRows = (recordId: string, stored: Record<string, unknown>[]) => {
                if (!files || !rows) return
                const target = rows as unknown as FerrobaseCollection<CollectionHandle>
                const wanted = new Set(sent.map(({ file }) => file.id))
                for (const row of stored) {
                    const isOfForm = fileKeys.has(String(row[files.fieldColumn]))
                    if (isOfForm && !wanted.has(String(row.id)))
                        deleteFileRow(target, String(row.id))
                }
                const context = {
                    files,
                    recordId,
                    userId: user.id,
                    record: { ...next, id: recordId } as Record<string, unknown>,
                }
                for (const { field, file } of sent) {
                    if (!stored.some(row => row.id === file.id))
                        insertFileRow(target, context, field.key, file)
                }
            }
            const attempt = (stored: Record<string, unknown>[]) =>
                saveNewRecord(collection, record, {
                    values: next,
                    insert: (id): Transaction =>
                        atomic(() => {
                            insert(id, next)
                            writeRows(id, stored)
                        }),
                    change: (id, changed): Transaction =>
                        atomic(() => {
                            change(id, changed)
                            writeRows(id, stored)
                        }),
                })
            // After a lost answer the server can have the record and its rows
            const hasLost = record.store.getState().sent.length > 0
            if (hasLost && files && rows) {
                const ofRecord = { column: files.recordColumn, value: record.store.getState().id }
                await withStoredRows(
                    rows as unknown as FerrobaseCollection<CollectionHandle>,
                    ofRecord,
                    attempt
                )
            } else await attempt([])
            for (const { pendingId } of picked) usePendingFiles.getState().remove(pendingId)
            uploads.forget()
        } catch (error) {
            // The server deleted an upload that no record had for a day: the next Create sends it again
            if (error instanceof FerrobaseError && error.code === 'invalid_row') uploads.forget()
            throw error
        } finally {
            uploads.end(picked)
        }
    }
}
