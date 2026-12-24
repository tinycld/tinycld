import { setFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import {
    type ComputedCells,
    expectedValues,
    type LiveDraft,
    type Merged,
    nextLimit,
    noteFailed,
    noteSaved,
    noteSent,
    notesOf,
    possiblePositions,
    receive,
    type Sent,
    startDraft,
} from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { rowsOf } from '@tinycld/core/shared/internal/lib/forms/sent-changes'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { useLayoutEffect, useRef, useState } from 'react'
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

/** One visit of the form to one record. */
interface Session {
    recordId: string
    state: LiveDraft
    /** What the form had when it went to another record. A change that waited is still saved from it. */
    left?: Pick<Input, 'values' | 'complete' | 'computedOf'>
    /** The last plan of a save that is not ready. */
    turn: Promise<unknown> | null
}

const startSession = (recordId: string, values: FormValues): Session => ({
    recordId,
    state: startDraft(values),
    turn: null,
})

interface Input {
    form: Form
    recordId: string
    /** The values of the live record. A table whose rows are not loaded is not a key of it. */
    values: FormValues
    /** False while there is no form definition: then `values` says nothing. */
    isReady: boolean
    computedOf: ComputedCells
    /** The values with each table row complete. */
    complete: (values: FormValues) => FormValues
}

type Step = (state: LiveDraft, draft: FormValues, computedOf: ComputedCells, now: number) => Merged

/**
 * Keeps a form over a live record: the changes of other people come in, and the changes of the user stay. The rules are
 * in `live-draft.ts`. react-hook-form gets only the result, because it merges a list by index, which puts an edit into
 * another row. Nothing here depends on a mounted field: a hidden table or a page that is not open merges the same way.
 *
 * What it returns belongs to the record of this render, also after the form went to another record.
 */
export function useLiveDraft(input: Input) {
    const { form, recordId, values } = input
    const [held, hold] = useState(() => startSession(recordId, values))
    const session = held.recordId === recordId ? held : startSession(recordId, values)
    if (session !== held) hold(session)

    const latest = useRef(input)
    const shown = useRef<Session | null>(null)
    const senders = useRef(new WeakMap<FormValues, Session>())
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const isMounted = useRef(false)

    const typed = () => session.left?.values ?? form.getValues()

    /** At its limit, a save says nothing more about the live values, and no other event comes to tell it. */
    const waitForLimit = () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        const current = shown.current
        const at = current ? nextLimit(current.state) : undefined
        if (!current || at === undefined || !isMounted.current) return
        timer.current = setTimeout(
            () =>
                change(current, (state, draft, computedOf, now) =>
                    receive(state, draft, {}, computedOf, now)
                ),
            Math.max(at - Date.now(), 0)
        )
    }

    const change = (target: Session, step: Step) => {
        const { left } = target
        const { complete, computedOf } = left ?? latest.current
        const draft = complete(copyValues(left?.values ?? form.getValues()))
        const merged = step(target.state, draft, computedOf, Date.now())
        const isShown =
            sameValue(merged.state.base, target.state.base) && sameValue(merged.draft, draft)
        target.state = merged.state
        if (left) {
            target.left = { ...left, values: merged.draft }
            return
        }
        if (!isShown) show(form, draft, merged)
        setFieldNotes(form.control, notesOf(merged.state, computedOf))
        waitForLimit()
    }

    useLayoutEffect(() => {
        isMounted.current = true
        return () => {
            isMounted.current = false
            if (timer.current) clearTimeout(timer.current)
        }
    }, [])

    // An effect, because the form is a store outside React. It runs before the paint, so no frame shows an edit in the
    // row of another person. Each commit can bring new live values, so it has no dependencies.
    useLayoutEffect(() => {
        const { complete, computedOf } = latest.current
        latest.current = input
        if (!input.isReady) return
        const before = shown.current
        shown.current = session
        if (before && before !== session) {
            // An edit of one record must never go into another one
            before.left = { values: copyValues(form.getValues()), complete, computedOf }
            session.state = startDraft(values)
            form.reset(copyValues(values))
            setFieldNotes(form.control, {})
            waitForLimit()
            return
        }
        const { live } = session.state
        if (Object.keys(values).every(key => key in live && sameValue(values[key], live[key])))
            return
        change(session, (state, draft, computedOf, now) =>
            receive(state, draft, values, computedOf, now)
        )
    })

    return {
        /** What the user has in the form now, or had when the form went to another record. */
        typed,
        hasLeft: () => session.left !== undefined,
        /** What the next save starts from. */
        expected: () => expectedValues(session.state),
        possiblePositions: (field: string, live: Record<string, number>) =>
            possiblePositions(session.state, field, live),
        /** Runs `task` after the one before it, so that two plans never start from the same values. */
        inTurn: <T>(task: () => Promise<T>): Promise<T> => {
            const run = session.turn ? session.turn.then(task) : task()
            const turn = run
                .catch(() => {})
                .then(() => {
                    if (session.turn === turn) session.turn = null
                })
            session.turn = turn
            return run
        },
        noteSent: (from: FormValues, sent: Sent) => {
            session.state = noteSent(session.state, from, sent, input.computedOf, Date.now())
            senders.current.set(sent.written, session)
            waitForLimit()
        },
        noteSaved: (written: FormValues) => {
            const sender = senders.current.get(written)
            if (!sender) return
            change(sender, (state, draft, computedOf, now) =>
                noteSaved(state, draft, written, computedOf, now)
            )
        },
        /** With no `written`, each save of this record that is on its way failed. */
        noteFailed: (written?: FormValues) => {
            const sender = written ? senders.current.get(written) : session
            if (!sender) return
            change(sender, (state, draft, computedOf, now) =>
                noteFailed(state, draft, written, computedOf, now)
            )
        },
        /** True for a save of a record that the form left: its error has no field on the screen. */
        isOfLeftRecord: (written: FormValues) => senders.current.get(written)?.left !== undefined,
    }
}
