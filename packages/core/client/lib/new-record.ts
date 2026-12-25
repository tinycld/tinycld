import { type FerrobaseCollection, FerrobaseError, newId } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { type Collection, createLiveQueryCollection, eq, type Transaction } from '@tanstack/db'
import { hasCode, saved } from '@tinycld/core/client/internal/lib/refusals'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { useState } from 'react'
import { createStore, type StoreApi, useStore } from 'zustand'

interface RecordState {
    id: string
    /** A save got no answer, so the server can have the record: no text may say that it is not saved. */
    isMaybeSaved: boolean
}

export interface NewRecord extends RecordState {
    /** For `saveNewRecord`, which needs the state of now, and not the one of the last render. */
    store: StoreApi<RecordState>
}

const fresh = (): RecordState => ({ id: newId(), isMaybeSaved: false })

/**
 * The record that a form makes. Give it to `saveNewRecord`, which keeps its id for each try until a save succeeds, and
 * then gives it a new id for the next record. A form that the user can cancel needs a new `key` at each open: after a
 * lost answer, the next draft would else be a change of the canceled one.
 */
export function useNewRecordId(): NewRecord {
    const [{ store }] = useState(makeNewRecord)
    const { id, isMaybeSaved } = useStore(store)
    return { id, isMaybeSaved, store }
}

export type RecordOfDraft = Pick<NewRecord, 'store'>

/** The same outside of a component, for a draft that a store keeps. */
export const makeNewRecord = (): RecordOfDraft => ({ store: createStore(fresh) })

export const LOOK_MS = 15_000

interface NewRecordWrites {
    /** Inserts the record with this id. With other rows that belong to it, give an `atomic`. */
    insert: (id: string) => Transaction
    /**
     * Writes the values of the form to the record, which the server has already. It needs an `update` rule for the person
     * who creates. It replaces a change that another person made since the lost save.
     */
    change: (id: string) => Transaction
}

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
 *                 insert: id => parts.insert({ id, name }),
 *                 change: id => parts.update(id, draft => void (draft.name = name)),
 *             }),
 *     })
 */
export async function saveNewRecord<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    { store }: RecordOfDraft,
    writes: NewRecordWrites
): Promise<void> {
    const { id, isMaybeSaved } = store.getState()
    const save = isMaybeSaved ? saveAgain : saveFirst
    // Another save of the same record can end first, for example after a double press
    const setState = (next: RecordState) => {
        if (store.getState().id === id) store.setState(next)
    }
    try {
        await save(collection, id, writes)
    } catch (error) {
        if (isUnknown(error)) setState({ id, isMaybeSaved: true })
        throw error
    }
    setState(fresh())
}

function saveFirst<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    { insert, change }: NewRecordWrites
): Promise<void> {
    // The store has the record only while another save of it runs
    return saved(collection.has(id) ? change(id) : insert(id), isRefusal)
}

async function saveAgain<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    { insert, change }: NewRecordWrites
): Promise<void> {
    const changeStored = () => withStoredRow(collection, id, () => saved(change(id), isRefusal))
    // First, and not after a refusal: the values of the own record can clash with the insert, which then says "taken"
    if (await changeStored()) return
    try {
        await saved(insert(id), isRefusal)
    } catch (error) {
        // The lost write can come between the look and the insert
        if (!isConflict(error) || !(await changeStored())) throw error
    }
}

/** Runs `work` while the store holds the row, which a change needs. False when the server does not have the row. */
async function withStoredRow<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    work: () => Promise<void>
): Promise<boolean> {
    // TypeScript cannot see the fields of a row of the generic `C`, but each row has an id
    const rows = collection as unknown as Collection<{ id: string }, string>
    // With an order and a limit, it is a subscription of its own. A query of the screen for the same id would share its
    // answer, which can be older than the record
    const found = createLiveQueryCollection({
        query: q =>
            q
                .from({ row: rows })
                .where(({ row }) => eq(row.id, id))
                .orderBy(({ row }) => row.id)
                .limit(1),
    })
    try {
        await answerOf(found.toArrayWhenReady())
        if (!collection.has(id)) return false
        await work()
        return true
    } finally {
        await found.cleanup()
    }
}

/** With no answer, nobody knows more than after the lost save, also when this request itself did not go out. */
async function answerOf(load: Promise<unknown>): Promise<void> {
    const limit = {
        ms: LOOK_MS,
        signal: new AbortController().signal,
        errorAtLimit: () => new Error('the server did not tell in time if it has the record'),
    }
    try {
        await withTimeLimit(limit, () => load)
    } catch (cause) {
        const error = new FerrobaseError('unknown_outcome', 'the record can be stored')
        error.cause = cause
        throw error
    }
}
