import { useCollectionByName } from '@ferrobase/client/react'
import type { Collection } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'

type Row = { id: string } & Record<string, unknown>
type Match = Record<string, string | number | boolean>

export interface RecordChoice {
    id: string
    name: string
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/**
 * How the picker names a record, by the address of its collection. Core cannot name a collection of a package, so a param
 * that points to one shows an input for the id.
 */
const NAMES: Readonly<Record<string, (row: Row) => string>> = {
    'core/labels': ({ name }) => textOf(name),
    users: ({ name, email }) => memberName({ name: textOf(name), email: textOf(email) }),
}

export const hasRecordPicker = (target: string | undefined): target is string =>
    target !== undefined && Object.hasOwn(NAMES, target)

const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** The most choices that the menu shows at one time. */
export const MAX_CHOICES = 50

/** The choices whose name has each word of `term`, by name. `match` are fields that a row must have. */
export function choicesOf(
    target: string,
    rows: readonly Row[],
    { term = '', match = {} }: { term?: string; match?: Match }
): RecordChoice[] {
    const nameOf = NAMES[target] ?? (({ id }: Row) => id)
    const words = term.toLowerCase().split(/\s+/).filter(Boolean)
    const wanted = Object.entries(match)
    return rows
        .filter(row => wanted.every(([key, value]) => row[key] === value))
        .filter(row => row.deleted !== true)
        .map(row => ({ id: row.id, name: nameOf(row) }))
        .filter(({ name }) => words.every(word => name.toLowerCase().includes(word)))
        .sort((a, b) => COLLATOR.compare(a.name, b.name))
}

// The answer of the server has at most 1,000 rows in an order
const MAX_ROWS = 1000

/**
 * The records of a collection that the user can choose. The words are looked up in the rows of the client, because the
 * filter of a live query has no search in a text.
 */
export function useRecordRows(target: string) {
    // TypeScript cannot see the fields of a collection whose name is data
    const collection = useCollectionByName(target) as unknown as Collection<Row, string> | undefined
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['record-choices', target],
        query: q =>
            collection
                ? q
                      .from({ row: collection })
                      .orderBy(({ row }) => row.name as string)
                      .limit(MAX_ROWS)
                : null,
    })
    const rows = (data ?? []) as Row[]
    return {
        rows,
        /** The name search finds nothing past these rows. */
        isCut: rows.length === MAX_ROWS,
        isReady,
        isError: isLoadingError || isCrashed,
        retry: () => {
            if (collection === undefined) return
            reloadQuery(collection, query).catch(error =>
                logFailure('automation.record-choices', error)
            )
        },
    }
}
