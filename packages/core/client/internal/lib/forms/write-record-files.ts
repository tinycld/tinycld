// The writes of the files of a record of a form host. The collections and columns are names that the host gives at run
// time, so their rows are read and written as plain objects.
import type { FerrobaseCollection } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { planFileWrites, type SentFile } from '@tinycld/core/client/internal/lib/forms/record-files'
import { saved } from '@tinycld/core/client/internal/lib/refusals'
import { withStoredRow, withStoredRows } from '@tinycld/core/client/internal/lib/stored-row'
import { atomic } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { fileValueOf } from '@tinycld/core/shared/internal/lib/forms/file-fields'

type Files = NonNullable<FormHost['files']>
type Collection = FerrobaseCollection<CollectionHandle>

interface Writer {
    insert: (row: Record<string, unknown>) => unknown
    update: (id: string, change: (draft: Record<string, unknown>) => void) => unknown
    delete: (id: string) => unknown
    get: (id: string) => Record<string, unknown> | undefined
}

const writerOf = (collection: Collection) => collection as unknown as Writer

interface RowContext {
    files: Files
    recordId: string
    userId: string
    /** The record, for the columns that the host copies to each row. */
    record: Record<string, unknown>
}

/** A column of an array or an object has no single value, so only the others are copied. */
export function copiedColumns({ files, record }: Pick<RowContext, 'files' | 'record'>) {
    const copied = Object.entries(files.copyColumns).flatMap(([to, from]) => {
        const value = record[from]
        const isScalar = ['string', 'number', 'boolean'].includes(typeof value)
        return isScalar ? [[to, value] as const] : []
    })
    return Object.fromEntries(copied)
}

/** The row of an uploaded file, without the record that it belongs to. Its id is that of the file. */
export function fileRowOf(
    files: Files,
    userId: string,
    fieldKey: string,
    { id, name, size }: SentFile
) {
    return {
        id,
        [files.fieldColumn]: fieldKey,
        [files.fileColumn]: id,
        [files.nameColumn]: name,
        [files.sizeColumn]: size,
        [files.uploaderColumn]: userId,
    } as { id: string } & Record<string, unknown>
}

/** Inserts the row of an uploaded file. Call it inside an `atomic`. */
function insertFileRow(rows: Collection, context: RowContext, fieldKey: string, file: SentFile) {
    const { files, recordId, userId } = context
    writerOf(rows).insert({
        ...copiedColumns(context),
        ...fileRowOf(files, userId, fieldKey, file),
        [files.recordColumn]: recordId,
    })
}

export interface FieldFiles {
    host: FormHost
    files: Files
    rows: Collection
    records: Collection
    recordId: string
    fieldKey: string
    isColumn: boolean
    multiple: boolean
    userId: string
}

/**
 * One write for the rows and the value of a file field. It asks the server for the rows first, so after a lost answer a
 * second run writes only what the server does not have.
 */
export async function writeFieldFiles(
    field: FieldFiles,
    change: { sent?: SentFile[]; removed?: string[] }
): Promise<void> {
    const { host, files, rows, records, recordId, fieldKey, isColumn, multiple } = field
    await withStoredRows(rows, files.recordColumn, recordId, async found => {
        const stored = found
            .filter(row => row[files.fieldColumn] === fieldKey)
            .map(row => String(row.id))
        const plan = planFileWrites(stored, { ...change, multiple })
        if (plan.insert.length === 0 && plan.remove.length === 0) return
        const isThere = await withStoredRow(records, recordId, () =>
            saved(
                atomic(() => {
                    const record = writerOf(records).get(recordId) ?? {}
                    const context = { ...field, record }
                    for (const file of plan.insert) insertFileRow(rows, context, fieldKey, file)
                    for (const id of plan.remove) writerOf(rows).delete(id)
                    const value = fileValueOf(plan.ids, multiple)
                    writerOf(records).update(recordId, draft => {
                        if (isColumn) draft[fieldKey] = value
                        else {
                            const custom = draft[host.fieldsColumn] as object | null
                            draft[host.fieldsColumn] = { ...custom, [fieldKey]: value }
                        }
                    })
                }),
                () => false
            )
        )
        if (!isThere) throw new UserError('This record is not there any more.')
    })
}
