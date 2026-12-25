import { type FerrobaseCollection, newId } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { Transaction } from '@tanstack/db'
import { hasCode, saved } from '@tinycld/core/client/internal/lib/refusals'
import { withStoredRow } from '@tinycld/core/client/internal/lib/stored-row'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { useState } from 'react'
import { createStore, type StoreApi, useStore } from 'zustand'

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

interface NewRecordWrites<V extends object> {
    /** What the user can change in the form, as the record has it. */
    values: V
    /** Inserts the record with this id. With other rows that belong to it, give an `atomic`. */
    insert: (id: string) => Transaction
    /**
     * Writes `changed` to the record, which the server has already: the values that the user changed since the lost save.
     * It must write no others, because another person can have changed them. It needs an `update` rule for the person who
     * creates.
     */
    change: (id: string, changed: Partial<V>) => Transaction
}

/** The values that differ from one of the lost saves: nobody knows which of them the server has. */
function changedSince<V extends object>(values: V, sent: readonly object[]): Partial<V> {
    const isSame = (key: string, value: unknown) =>
        sent.every(old => sameValue((old as Record<string, unknown>)[key], value))
    const changed = Object.entries(values).filter(([key, value]) => !isSame(key, value))
    return Object.fromEntries(changed) as Partial<V>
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
 *                 values: { name },
 *                 insert: id => parts.insert({ id, name }),
 *                 change: (id, changed) => parts.update(id, draft => void Object.assign(draft, changed)),
 *             }),
 *     })
 */
export async function saveNewRecord<C extends CollectionHandle, V extends object>(
    collection: FerrobaseCollection<C>,
    { store }: RecordOfDraft,
    { values, insert, change }: NewRecordWrites<V>
): Promise<void> {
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
    const changeStored = () =>
        withStoredRow(collection, id, async () => {
            const changed = changedSince(values, sent)
            if (Object.keys(changed).length > 0) await send(change(id, changed))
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
    else await send(collection.has(id) ? change(id, values) : insert(id))
    setState(fresh())
}
