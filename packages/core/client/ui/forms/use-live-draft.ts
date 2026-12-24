import { setFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import {
    type ComputedCells,
    expectedValues,
    type LiveDraft,
    type Merged,
    noteFailed,
    noteSaved,
    noteSent,
    notesOf,
    receive,
    type Sent,
    startDraft,
} from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { rowsOf } from '@tinycld/core/shared/internal/lib/forms/sent-changes'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { useLayoutEffect, useRef } from 'react'
import type { UseFormReturn } from 'react-hook-form'

type Form = UseFormReturn<FormValues>

/** react-hook-form changes the rows of the form in place, so no row may be in the form and in the state of this hook. */
const copyOf = (value: unknown) =>
    Array.isArray(value) && rowsOf(value) ? value.map(row => ({ ...row })) : value

export const copyValues = (values: FormValues): FormValues =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, copyOf(value)]))

interface CellError {
    type?: string
    message?: string
}

/** The errors of the cells have the index of their row in their name, so they must go with the row. */
function moveCellErrors(form: Form, field: string, from: unknown, to: unknown) {
    const errors: unknown = form.getFieldState(field).error
    const [before, after] = [rowsOf(from), rowsOf(to)]
    if (!Array.isArray(errors) || !before || !after) return
    const places = new Map(after.map((row, index) => [row.id, index] as const))
    if (before.length === after.length && before.every((row, i) => places.get(row.id) === i)) return
    const moved = before.flatMap((row, index) => {
        const at = places.get(row.id)
        const ofRow: Record<string, CellError | undefined> = errors[index] ?? {}
        if (at === undefined) return []
        return Object.entries(ofRow).map(([cell, error]) => ({
            name: `${field}.${at}.${cell}`,
            error,
        }))
    })
    form.clearErrors(field)
    for (const { name, error } of moved)
        form.setError(name, { type: error?.type, message: error?.message })
}

/**
 * The merged values as the form must hold them. A cell that the merge did not change keeps the exact value of its
 * input: a cleared number is an empty text there and null in the draft, and to swap them would disturb the typing.
 */
function asTyped(raw: unknown, draft: unknown, merged: unknown): unknown {
    if (sameValue(draft, merged)) return raw
    const [typed, before, after] = [rowsOf(raw), rowsOf(draft), rowsOf(merged)]
    if (!typed || !before || !after || !merged) return merged
    const typedById = new Map(typed.map(row => [row.id, row] as const))
    const beforeById = new Map(before.map(row => [row.id, row] as const))
    return after.map(row => {
        const [own, old] = [typedById.get(row.id), beforeById.get(row.id)]
        if (!own || !old) return row
        const cells = Object.entries(row).map(([cell, value]) => [
            cell,
            cell in own && sameValue(value, old[cell]) ? own[cell] : value,
        ])
        return { ...row, ...Object.fromEntries(cells) }
    })
}

/** Gives the form the merged values, and `base` as its default values: a field that differs from them is dirty. */
function show(form: Form, before: FormValues, { state, draft }: Merged) {
    for (const field of Object.keys(draft)) moveCellErrors(form, field, before[field], draft[field])
    if (!sameValue(before, draft)) {
        const raw = form.getValues()
        const next = Object.keys(draft).map(key => [
            key,
            asTyped(raw[key], before[key], draft[key]),
        ])
        form.setValues(copyValues(Object.fromEntries(next)))
    }
    form.resetDefaultValues(copyValues(state.base))
}

interface Input {
    form: Form
    recordId: string
    /** The values of the live record. A table whose rows are not loaded is not a key of it. */
    values: FormValues
    /** False while there is no form definition: then `values` says nothing. */
    isReady: boolean
    computedOf: ComputedCells
    /** The values of the form, with each table row complete. */
    readDraft: () => FormValues
}

/**
 * Keeps a form over a live record: the changes of other people come in, and the changes of the user stay. The rules are
 * in `live-draft.ts`. react-hook-form gets only the result, because it merges a list by index, which puts an edit into
 * another row. Nothing here depends on a mounted field: a hidden table or a page that is not open merges the same way.
 */
export function useLiveDraft(input: Input) {
    const latest = useRef(input)
    latest.current = input
    const { recordId, values } = input
    const kept = useRef<{ recordId: string; state: LiveDraft } | null>(null)
    if (kept.current === null) kept.current = { recordId, state: startDraft(values) }
    const current = kept.current

    const change = (step: (state: LiveDraft, draft: FormValues, now: number) => Merged) => {
        const { form, computedOf, readDraft } = latest.current
        const draft = readDraft()
        const merged = step(current.state, draft, Date.now())
        const isShown =
            sameValue(merged.state.base, current.state.base) && sameValue(merged.draft, draft)
        current.state = merged.state
        if (!isShown) show(form, draft, merged)
        setFieldNotes(form.control, notesOf(merged.state, computedOf))
    }

    // An effect, because the form is a store outside React. It runs before the paint, so no frame shows an edit in the
    // row of another person. Each commit can bring new live values, so it has no dependencies.
    useLayoutEffect(() => {
        const { form, isReady, computedOf } = latest.current
        if (!isReady) return
        if (current.recordId !== recordId) {
            // An edit of one record must never go into another one
            current.recordId = recordId
            current.state = startDraft(values)
            form.reset(copyValues(values))
            setFieldNotes(form.control, {})
            return
        }
        const { live } = current.state
        if (Object.keys(values).every(key => key in live && sameValue(values[key], live[key])))
            return
        change((state, draft, now) => receive(state, draft, values, computedOf, now))
    })

    return {
        /** What the next save starts from. */
        expected: () => expectedValues(current.state),
        noteSent: (from: FormValues, sent: Sent) => {
            const { computedOf } = latest.current
            current.state = noteSent(current.state, from, sent, computedOf, Date.now())
        },
        noteSaved: (sent: Sent) =>
            change((state, draft, now) =>
                noteSaved(state, draft, sent, latest.current.computedOf, now)
            ),
        noteFailed: (written?: FormValues) =>
            change((state, draft, now) =>
                noteFailed(state, draft, written, latest.current.computedOf, now)
            ),
    }
}
