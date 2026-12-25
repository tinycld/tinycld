import { type FerrobaseCollection, newId } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { Transaction } from '@tanstack/db'
import { hasCode, saved } from '@tinycld/core/client/internal/lib/refusals'
import { withStoredRow } from '@tinycld/core/client/internal/lib/stored-row'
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
    const [store] = useState(() => createStore(fresh))
    const { id, isMaybeSaved } = useStore(store)
    return { id, isMaybeSaved, store }
}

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
    { store }: NewRecord,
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
