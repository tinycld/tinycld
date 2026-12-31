import { type FerrobaseCollection, newId } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { Collection, Transaction } from '@tanstack/db'
import { hasCode, saved } from '@tinycld/core/client/internal/lib/refusals'
import { withStoredRow, withStoredRows } from '@tinycld/core/client/internal/lib/stored-row'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { atomic } from '@tinycld/core/client/lib/mutations'
import { createStore, type StoreApi, useStore } from '@tinycld/core/client/lib/store'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { useState } from 'react'

interface RecordState {
    id: string
    /** The values of each save with no answer. */
    sent: readonly object[]
}

export interface NewRecord {
    id: string
    /** A save got no answer, so the server can have the record: no text may say that it is not saved. */
    isMaybeSaved: boolean
    /** For `saveNewRecord`, which needs the state of now, and not the one of the last render. */
    store: StoreApi<RecordState>
}

const fresh = (): RecordState => ({ id: newId(), sent: [] })

/**
 * The record that a form makes. Give it to `saveNewRecord`, which keeps its id for each try until a save succeeds, and
 * then gives it a new id for the next record. A form that the user can cancel needs a new `key` at each open: after a
 * lost answer, the next draft would else be a change of the canceled one.
 */
export function useNewRecordId(): NewRecord {
    const [{ store }] = useState(makeNewRecord)
    const { id, sent } = useStore(store)
    return { id, isMaybeSaved: sent.length > 0, store }
}

export type RecordOfDraft = Pick<NewRecord, 'store'>

/** The same outside of a component, for a draft that a store keeps. */
export const makeNewRecord = (): RecordOfDraft => ({ store: createStore(fresh) })

/** Where the rows of one key of `values` are stored: rows of another collection that belong to the record. */
export interface RowsOfRecord {
    collection: Pick<FerrobaseCollection<CollectionHandle>, 'has'>
    /** The column of these rows with the id of the record. */
    parent: string
    /** The column with the place of a row in its list, `null` when the rows have no order. */
    position: string | null
    /**
     * Columns that each row gets when it is inserted, and that no change writes: for rows of a collection with no
     * `update` rule, where a copy of a value of the record must not be compared.
     */
    added?: object
}

interface NewRecordWrites<V extends object> {
    /**
     * What the user can change in the form, as the record has it. The rows that belong to the record are values too: a
     * list of whole rows with their ids, without the column of the record. Else a change of a row is lost after a lost
     * answer.
     */
    values: V
    /** The collection of each key of `values` that is a list of rows. */
    rows?: { [key in keyof V]?: RowsOfRecord }
    /** Inserts the record with this id, and its rows in the same `atomic`. */
    insert: (id: string) => Transaction
    /**
     * Writes `changed` to the record, which the server has already: the values that the user changed since the lost save,
     * without the rows, which core writes. It must write no others, because another person can have changed them. It must
     * not call `atomic`: its writes go in the one of core. It needs an `update` rule for the person who creates.
     */
    change: (id: string, changed: Partial<V>) => Transaction
}

type Row = { id: string }

export interface RowChanges<R extends Row> {
    insert: R[]
    update: { id: string; changed: Partial<R> }[]
    remove: string[]
}

/**
 * The writes of rows that the user changed since the lost saves `sent`, by row id. A row that the user did not change is
 * not in it, also when another person changed or removed it, and no row of another person is.
 */
export function rowChangesSince<R extends Row>(
    now: readonly R[],
    sent: readonly (readonly R[])[],
    isStored: (id: string) => boolean,
    position: string | null
): RowChanges<R> {
    const changes: RowChanges<R> = { insert: [], update: [], remove: [] }
    for (const row of now) {
        const versions = sent.map(rows => rows.find(old => old.id === row.id))
        // With no lost save, another save of the record runs, and nobody knows what the row had
        const isChanged = (key: string, value: unknown) =>
            versions.length === 0 ||
            versions.some(old => !old || !sameValue((old as Record<string, unknown>)[key], value))
        const changed = Object.entries(row).filter(
            ([key, value]) => key !== 'id' && isChanged(key, value)
        )
        if (changed.length === 0) continue
        if (isStored(row.id)) {
            // A save that did not have the row yet did not write it, so only those that had it say what the row has
            const written = versions.filter(old => old !== undefined) as Record<string, unknown>[]
            const cells = changed.filter(
                ([key, value]) =>
                    written.length === 0 || written.some(old => !sameValue(old[key], value))
            )
            if (cells.length > 0) {
                changes.update.push({
                    id: row.id,
                    changed: Object.fromEntries(cells) as Partial<R>,
                })
            }
            continue
        }
        // The save that stored the record had a row that each lost save had. So another person removed it, and a new
        // place, which the removal of a row above gives, is no reason to bring it back
        const wasStored = versions.length > 0 && versions.every(Boolean)
        const hasOnlyMoved = changed.every(([key]) => key === position)
        if (!(wasStored && hasOnlyMoved)) changes.insert.push(row)
    }
    const kept = new Set(now.map(row => row.id))
    const gone = new Set(sent.flat().map(row => row.id))
    changes.remove = [...gone].filter(id => !kept.has(id) && isStored(id))
    return changes
}

const isRow = (value: unknown): value is Row =>
    typeof value === 'object' && value !== null && typeof (value as Partial<Row>).id === 'string'

const isRowList = (value: unknown): value is Row[] =>
    Array.isArray(value) && value.length > 0 && value.every(isRow)

/** The values that differ from one of the lost saves: nobody knows which of them the server has. */
function changedSince<V extends object>(values: V, sent: readonly object[]): Partial<V> {
    const isSame = (key: string, value: unknown) =>
        sent.every(old => sameValue((old as Record<string, unknown>)[key], value))
    const changed = Object.entries(values).filter(([key, value]) => !isSame(key, value))
    return Object.fromEntries(changed) as Partial<V>
}

/** A file field of a create form holds ids of the page until its files are uploaded. */
function hasWaitingFile(value: unknown): boolean {
    if (typeof value === 'string') return Object.hasOwn(usePendingFiles.getState().files, value)
    if (typeof value !== 'object' || value === null) return false
    return Object.values(value).some(hasWaitingFile)
}

const rowCollectionOf = ({ collection }: RowsOfRecord) =>
    collection as unknown as FerrobaseCollection<CollectionHandle>

const isRefusal = () => false
const isUnknown = hasCode('unknown_outcome')
const isConflict = hasCode('conflict')

/**
 * Saves the record of a create form. The answer of a save can get lost (`unknown_outcome`), and a second insert with a
 * new id would then make a second record. So the save after it looks first if the server has the record, and changes it.
 *
 *     const record = useNewRecordId()
 *     const create = useMutation({
 *         mutationFn: ({ name }: Values) =>
 *             saveNewRecord(parts, record, {
 *                 values: { name },
 *                 insert: id => parts.insert({ id, name }),
 *                 change: (id, changed) => parts.update(id, draft => void Object.assign(draft, changed)),
 *             }),
 *     })
 *
 * With rows that belong to the record, give them in `values`, and their collection in `rows`:
 * `values: { name, lines }`, `rows: { lines: { collection: partLines, parent: 'part', position: 'position' } }`.
 */
export async function saveNewRecord<C extends CollectionHandle, V extends object>(
    collection: FerrobaseCollection<C>,
    { store }: RecordOfDraft,
    { values, rows, insert, change }: NewRecordWrites<V>
): Promise<void> {
    if (hasWaitingFile(values)) {
        throw new Error(
            'saveNewRecord: a file waits for its upload. A create form with a file field saves with useSaveRecordWithFiles'
        )
    }
    const rowsOfKey = Object.entries(rows ?? {}) as [string, RowsOfRecord][]
    const { id, sent } = store.getState()
    // Another save of the same record can end first, for example after a double press
    const setState = (next: RecordState) => {
        if (store.getState().id === id) store.setState(next)
    }
    const send = async (transaction: Transaction) => {
        try {
            await saved(transaction, isRefusal)
        } catch (error) {
            if (isUnknown(error)) setState({ id, sent: [...sent, values] })
            throw error
        }
    }
    const entryOf = (object: object, key: string) => (object as Record<string, unknown>)[key]

    /** Writes `changed` and the changed rows to the record, which the store holds. */
    const writeStored = async (changed: Partial<V>) => {
        const named = new Set(rowsOfKey.map(([key]) => key))
        const columns = Object.fromEntries(
            Object.entries(changed).filter(([key]) => !named.has(key))
        ) as Partial<V>
        const stored = collection.get(id) as object
        // A list of rows that the record has no column for: with no write of it, a save would drop it in silence
        const isLost = (key: string) =>
            !(key in stored) && [values, ...sent].some(old => isRowList(entryOf(old, key)))
        const unnamed = Object.keys(columns).find(isLost)
        if (unnamed !== undefined) {
            throw new Error(`saveNewRecord: \`rows\` must name the collection of "${unnamed}"`)
        }
        const hasColumns = Object.keys(columns).length > 0
        const changedRows = rowsOfKey.filter(([key]) => key in changed)
        if (changedRows.length === 0) {
            if (hasColumns) await send(change(id, columns))
            return
        }
        await holdingRows(changedRows, async () => {
            const writes = changedRows.flatMap(([key, target]) => rowWrites(key, target))
            if (!hasColumns && writes.length === 0) return
            const all = atomic(() => {
                if (hasColumns) change(id, columns)
                for (const write of writes) write()
            })
            await send(all)
        })
    }

    const holdingRows = (
        targets: [string, RowsOfRecord][],
        work: () => Promise<void>
    ): Promise<void> => {
        const [first, ...others] = targets
        if (!first) return work()
        const [, target] = first
        return withStoredRows(rowCollectionOf(target), target.parent, id, () =>
            holdingRows(others, work)
        )
    }

    const rowWrites = (key: string, target: RowsOfRecord): (() => void)[] => {
        const listOf = (object: object) => (entryOf(object, key) ?? []) as Row[]
        const stored = rowCollectionOf(target) as unknown as Collection<Row, string>
        const isStored = (rowId: string) => stored.has(rowId)
        const changes = rowChangesSince(listOf(values), sent.map(listOf), isStored, target.position)
        return [
            ...changes.insert.map(
                row => () => stored.insert({ ...target.added, ...row, [target.parent]: id })
            ),
            ...changes.update.map(
                ({ id: rowId, changed }) =>
                    () =>
                        stored.update(rowId, draft => {
                            Object.assign(draft, changed)
                        })
            ),
            ...changes.remove.map(rowId => () => stored.delete(rowId)),
        ]
    }

    const changeStored = () =>
        withStoredRow(collection, id, async () => {
            const changed = changedSince(values, sent)
            if (Object.keys(changed).length > 0) await writeStored(changed)
        })
    const saveAgain = async () => {
        // First, and not after a refusal: the values of the own record can clash with the insert, which then says "taken"
        if (await changeStored()) return
        try {
            await send(insert(id))
        } catch (error) {
            // The lost write can come between the look and the insert
            if (!isConflict(error) || !(await changeStored())) throw error
        }
    }
    if (sent.length > 0) await saveAgain()
    // The store has the record only while another save of it runs
    else if (collection.has(id)) await writeStored(values)
    else await send(insert(id))
    setState(fresh())
}
