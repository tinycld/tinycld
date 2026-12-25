import type { FieldNotes } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { useSyncExternalStore } from 'react'

// What another person did to the fields that the user changed, for each edit form. The key is the `control` of the form,
// which each field gets, so a host cannot forget to pass the notes on: without them, a save overwrites with no sign.
interface NoteStore {
    notes: Record<string, FieldNotes>
    listeners: Set<() => void>
}

/** The look after a lost answer brought a note that the user did not see yet, so the save did not go out. */
export const CHANGED_MEANWHILE =
    'Another person changed this in the meantime. Look at the change, then save again.'
/** The same, when the user left the form: nobody can look at the note. */
export const NOT_SAVED_MEANWHILE =
    'Another person changed this in the meantime. Your change was not saved.'

const stores = new WeakMap<object, NoteStore>()

function storeOf(control: object): NoteStore {
    const known = stores.get(control)
    if (known) return known
    const store: NoteStore = { notes: {}, listeners: new Set() }
    stores.set(control, store)
    return store
}

export function setFieldNotes(control: object, notes: Record<string, FieldNotes>): void {
    const store = storeOf(control)
    if (Object.keys(notes).length === 0 && Object.keys(store.notes).length === 0) return
    store.notes = notes
    for (const listener of [...store.listeners]) listener()
}

export const fieldNotesOf = (control: object, field: string): FieldNotes | undefined =>
    stores.get(control)?.notes[field]

/** The notes of one field. Undefined for a field with none, and in a form that edits no live record. */
export function useFieldNotes(control: object, field: string): FieldNotes | undefined {
    const subscribe = (listener: () => void) => {
        const { listeners } = storeOf(control)
        listeners.add(listener)
        return () => {
            listeners.delete(listener)
        }
    }
    const read = () => fieldNotesOf(control, field)
    return useSyncExternalStore(subscribe, read, read)
}
