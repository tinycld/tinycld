import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'
import { useFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { describedBy } from '@tinycld/core/client/lib/a11y-state'
import { createContext, useContext, useId } from 'react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import type { SelectOption } from './ButtonGroup'
import { fieldNoteText } from './live-note-text'

/** True in a cell of a form of a host. The cell draws the note, also for an input that a component of the host draws. */
export const NoteInCell = createContext(false)

interface InputNote<T extends FieldValues> {
    name: Path<T>
    control: Control<T>
    /** The name of the input for a screen reader. */
    label: string | undefined
    /** The value that the input shows. */
    value: unknown
    kind: 'text' | 'number' | 'toggle' | 'select' | 'custom'
    options?: readonly SelectOption[]
    /** The option for no value. */
    clearValue?: string
    /** The caller draws the error, and then also the note. */
    hideError: boolean
    /** The id of the note of the caller. */
    noteId?: string
}

/**
 * What another person did to the field of an input of the kit, for `LiveNoteText`. `noteId` is for the accessibility
 * props of the input: that of its own note while it shows, or the one of the caller.
 */
export function useInputNote<T extends FieldValues>(input: InputNote<T>) {
    const { name, control, value, kind, options, clearValue, hideError, noteId } = input
    const id = useId()
    const label = input.label ?? fieldLabel(name)
    const isInCell = useContext(NoteInCell)
    const notes = useFieldNotes(control, name)
    if (!notes || hideError || isInCell) return { note: { id, label, message: undefined }, noteId }
    const theirs = notes.theirs && { value: notes.theirs.value ?? clearValue }
    const message = fieldNoteText(kind, { ...notes, theirs }, value, options)
    return { note: { id, label, message }, noteId: describedBy(message ? id : undefined, noteId) }
}
