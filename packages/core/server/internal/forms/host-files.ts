import type { Address, ReadDb } from 'ferrobase:server'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

export interface HostFile {
    /** The key of the field of the form. */
    field: string
    name: string
    size: number
    fileId: string
    /** The id of the row that holds the file. */
    row: string
}

// The collection and its columns are names that the host gives at run time, which the types of a schema cannot follow
type FindByColumn = (
    collection: Address,
    query: {
        where: Record<string, { _eq: string } | { _gt: string } | { _in: string[] }>
        orderBy: { field: 'id'; direction: 'asc' }[]
        limit: number
    }
) => Promise<Record<string, unknown>[]>

const PAGE = 200

// The most values of one `_in`
const MOST_IN = 100

/** How many of the ids are of a row of the files of this record and this field. */
export async function countFilesOf(
    db: ReadDb,
    files: NonNullable<FormHostDef['files']>,
    recordId: string,
    field: string,
    ids: string[]
): Promise<number> {
    const find = db.find.bind(db) as unknown as FindByColumn
    const unique = [...new Set(ids)]
    let count = 0
    for (let start = 0; start < unique.length; start += MOST_IN) {
        const part = unique.slice(start, start + MOST_IN)
        const found = await find(files.collection as Address, {
            where: {
                id: { _in: part },
                [files.recordColumn]: { _eq: recordId },
                [files.fieldColumn]: { _eq: field },
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: part.length,
        })
        count += found.length
    }
    return count
}

/** True when each row of the files of this record and this field has its id in `ids`. */
export async function isEachFileRowIn(
    db: ReadDb,
    files: NonNullable<FormHostDef['files']>,
    recordId: string,
    field: string,
    ids: ReadonlySet<string>
): Promise<boolean> {
    const find = db.find.bind(db) as unknown as FindByColumn
    for (let after = ''; ; ) {
        const page = await find(files.collection as Address, {
            where: {
                [files.recordColumn]: { _eq: recordId },
                [files.fieldColumn]: { _eq: field },
                ...(after !== '' && { id: { _gt: after } }),
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: PAGE,
        })
        if (page.some(row => !ids.has(String(row.id)))) return false
        if (page.length < PAGE) return true
        after = String(page.at(-1)?.id)
    }
}

/** The files of a record of a host, with the rights of `db`, in the order of their ids. */
export async function hostRecordFiles(
    db: ReadDb,
    host: FormHostDef,
    recordId: string
): Promise<HostFile[]> {
    const { files } = host
    if (files === undefined) return []
    const find = db.find.bind(db) as unknown as FindByColumn
    // In pages: one read has a most number of rows, and a record can have more files than that
    const rows: Record<string, unknown>[] = []
    for (let after = ''; ; after = String(rows.at(-1)?.id)) {
        const page = await find(files.collection as Address, {
            where: {
                [files.recordColumn]: { _eq: recordId },
                ...(after !== '' && { id: { _gt: after } }),
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: PAGE,
        })
        rows.push(...page)
        if (page.length < PAGE) break
    }
    return rows.flatMap(row => {
        const fileId = row[files.fileColumn]
        if (typeof fileId !== 'string' || fileId === '') return []
        return {
            field: String(row[files.fieldColumn] ?? ''),
            name: String(row[files.nameColumn] ?? ''),
            size: Number(row[files.sizeColumn] ?? 0),
            fileId,
            row: String(row.id),
        }
    })
}
