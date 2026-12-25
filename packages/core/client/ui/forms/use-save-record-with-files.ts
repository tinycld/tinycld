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
    copiedColumns,
    fileRowOf,
} from '@tinycld/core/client/internal/lib/forms/write-record-files'
import { withStoredRows } from '@tinycld/core/client/internal/lib/stored-row'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { atomic } from '@tinycld/core/client/lib/mutations'
import {
    type NewRecord,
    type RowsOfRecord,
    saveNewRecord,
} from '@tinycld/core/client/lib/new-record'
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
    /** The collection of each key of `values` that is a list of rows, as `rows` of `saveNewRecord`. */
    rows?: { [key in keyof V]?: RowsOfRecord }
    /**
     * Inserts the record with this id, and its rows. It runs inside the `atomic` that inserts the rows of the files, so it
     * must not call `atomic`.
     */
    insert: (id: string, values: V) => void
    /** As `change` of `saveNewRecord`. */
    change: (id: string, changed: Partial<V>) => Transaction
}

/** The key of the rows of the files beside the values of the caller. */
const FILE_ROWS = '#files'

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

/**
 * Puts in each list the files that the server has and this form never sent: another person added them to the record
 * after a lost answer, and the value must still name them.
 */
function keepOthers(
    host: FormHost,
    definition: FormDefinition,
    split: SplitValues,
    stored: Record<string, unknown>[],
    sentBefore: readonly object[]
) {
    const { files } = host
    if (!files) return
    const mine = new Set(
        sentBefore.flatMap(values =>
            ((values as { [FILE_ROWS]?: { id: string }[] })[FILE_ROWS] ?? []).map(row => row.id)
        )
    )
    for (const field of fileFieldsOf(host, definition)) {
        if (!field.multiple) continue
        const others = stored
            .filter(row => row[files.fieldColumn] === field.key && !mine.has(String(row.id)))
            .map(row => String(row.id))
        if (others.length === 0) continue
        const section = sectionOf(split, field)
        section[field.key] = [...fileIdsOf(section[field.key]), ...others]
    }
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
 *             change: (id, changed) => widgets.update(id, draft => void Object.assign(draft, changed)),
 *         })
 *
 * A host with lines gives them in `values` and `rows`, as for `saveNewRecord`, and inserts them in `insert`. All goes in
 * one `atomic`, also after a lost answer.
 */
export function useSaveRecordWithFiles(host: FormHost) {
    const ferrobase = useFerrobase()
    const { user } = useAuth()
    const uploads = useSendPicked()

    return async function save<C extends CollectionHandle, V extends object>(
        collection: FerrobaseCollection<C>,
        record: NewRecord,
        options: NewRecordWithFiles<V>
    ): Promise<void> {
        const { definition, split, values, rows: ownRows, insert, change } = options
        const { files } = host
        const named = files && ferrobase.collectionByName(files.collection)
        const fileRows = named as unknown as FerrobaseCollection<CollectionHandle> | undefined
        const picked = pickedIn(host, definition, split)
        try {
            const sent = await uploads.send(picked)
            const { id: recordId, sent: lost } = record.store.getState()

            /** `stored` are the rows that the server has, which are read after a lost answer only. */
            const attempt = (stored: Record<string, unknown>[]) => {
                const ids = withSentIds(split, sent)
                if (files) keepOthers(host, definition, ids, stored, [...lost, sentRows(files)])
                const next = values(ids)
                // The rows of the files are rows of the record, as `saveNewRecord` knows them: after a lost answer it
                // removes only a row that was sent before and is not picked now
                const all = { ...next, ...(files && { [FILE_ROWS]: sentRows(files)[FILE_ROWS] }) }
                const added = files && {
                    ...copiedColumns({ files, record: { ...next, id: recordId } }),
                }
                const rows: Record<string, RowsOfRecord | undefined> = { ...ownRows }
                if (files && fileRows) {
                    const parent = files.recordColumn
                    rows[FILE_ROWS] = { collection: fileRows, parent, position: null, added }
                }
                return saveNewRecord<C, Record<string, unknown>>(collection, record, {
                    values: all as Record<string, unknown>,
                    rows,
                    insert: id =>
                        atomic(() => {
                            insert(id, next)
                            if (!files || !fileRows) return
                            const writer = fileRows as unknown as { insert: (row: object) => void }
                            for (const row of sentRows(files)[FILE_ROWS])
                                writer.insert({ ...added, ...row, [files.recordColumn]: id })
                        }),
                    change: (id, changed) => change(id, changed as Partial<V>),
                })
            }
            function sentRows(target: NonNullable<FormHost['files']>) {
                return {
                    [FILE_ROWS]: sent.map(({ field, file }) =>
                        fileRowOf(target, user.id, field.key, file)
                    ),
                }
            }
            // After a lost answer the server can have the record and its rows
            if (lost.length > 0 && files && fileRows) {
                await withStoredRows(fileRows, files.recordColumn, recordId, attempt)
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
