import { setFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { fillMissing, withoutFilled } from '@tinycld/core/client/internal/lib/forms/missing-values'
import { draftsInSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import { withUnknown } from '@tinycld/core/client/internal/lib/forms/unknown-values'
import {
    type LostRow,
    lostRowsOf,
    readLostRows,
} from '@tinycld/core/client/internal/lib/lost-writes'
import { hasCode } from '@tinycld/core/client/internal/lib/refusals'
import {
    type ComputedCells,
    endLost,
    expectedValues,
    type LiveDraft,
    lostFields,
    lostSaves,
    type Merged,
    nextLimit,
    noteEarlierFailed,
    noteFailed,
    noteOutcomes,
    noteRead,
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
import { isOtherContent, newKeysOf } from './use-lost-field'

type Form = UseFormReturn<FormValues>

/** react-hook-form changes the rows of the form in place, so no row may be in the form and in the state of this hook. */
const copyOf = (value: unknown) =>
    Array.isArray(value) && rowsOf(value) ? value.map(row => ({ ...row })) : value

export const copyValues = (values: FormValues): FormValues =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, copyOf(value)]))

/** `values` as the form must hold them. `fields` are the fields that the form has now. */
const filled = (values: FormValues, fields: readonly string[]): FormValues =>
    fillMissing(copyValues(values), [...Object.keys(values), ...fields])

/**
 * The base does not have the value of a save on its way, and a null over that value is of the user. An expired save says
 * nothing more: another person can have taken its value away.
 */
function readFrom(held: FormValues, { base, saves }: LiveDraft) {
    const open = saves.filter(({ state }) => state !== 'expired')
    const changed = open.flatMap(save => save.changes.map(({ field }) => [field, true]))
    return withoutFilled(held, { ...base, ...Object.fromEntries(changed) })
}

const valuesIn = (form: Form, state: LiveDraft) => readFrom(form.getValues(), state)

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

/**
 * Gives the form the merged values, and `base` as its default values: a field that differs from them is dirty. A field
 * of a lost save gets a default value that no value is equal to, so it is dirty also with the value that the store shows.
 */
function show(form: Form, before: FormValues, { state, draft }: Merged) {
    for (const field of Object.keys(draft)) moveCellErrors(form, field, before[field], draft[field])
    if (!sameValue(before, draft)) {
        const raw = form.getValues()
        const next = Object.keys(draft).map(key => [
            key,
            asTyped(raw[key], before[key], draft[key]),
        ])
        form.setValues(filled(Object.fromEntries(next), []))
    }
    // The form can hold a missing value as null or, from its first render, as undefined. Only the same one is no change
    const held = form.getValues()
    const missingIn = (key: string) => (held[key] === undefined ? undefined : null)
    const missing = Object.keys(held).filter(key => state.base[key] === undefined)
    const base = {
        ...copyValues(state.base),
        ...Object.fromEntries(missing.map(key => [key, missingIn(key)])),
    }
    form.resetDefaultValues(withUnknown(base, lostFields(state)))
}

type Rules = Pick<Input, 'complete' | 'computedOf'>

/** The values of one record that the user edits, and what is known of them. It can outlive its form, for its saves. */
export interface RecordDraft {
    recordKey: string
    state: LiveDraft
    /** The form that has the values. None before the first commit, and after the form left the record. */
    place?: { form: Form; rules: () => Rules; onChange: () => void }
    /** What the form had when it left the record. A change that waited is still saved from it. */
    left?: Rules & { values: FormValues }
    /** The rows of each save that got no answer, by its `written`. */
    lostRows: Map<FormValues, readonly LostRow[]>
    /** The last plan of a save that is not ready. */
    turn: Promise<unknown> | null
    /** The changes of fields that left the form, which the user knows are lost. */
    toldLost: FormValues
}

export const newRecordDraft = (recordKey: string, values: FormValues): RecordDraft => ({
    recordKey,
    state: startDraft(values),
    lostRows: new Map(),
    turn: null,
    toldLost: {},
})

/** One visit of the form to one record. */
interface Visit {
    recordKey: string
    /** A visit takes the draft of the one before when the saves of that one still run. */
    draft: RecordDraft
}

const startVisit = (recordKey: string, values: FormValues): Visit => ({
    recordKey,
    draft: newRecordDraft(recordKey, values),
})

/** The draft of each save, by the `written` of the save. */
const senders = new WeakMap<FormValues, RecordDraft>()

/** Changes the draft, and its form when it has one. */
function change(draft: RecordDraft, step: Step, isNew = false) {
    const { left, place } = draft
    const rules = left ?? place?.rules()
    const raw = left?.values ?? (place && valuesIn(place.form, draft.state))
    if (!rules || !raw) return
    const values = rules.complete(copyValues(raw))
    const merged = step(draft.state, values, rules.computedOf, Date.now())
    const isShown =
        !isNew &&
        sameValue(merged.state.base, draft.state.base) &&
        sameValue([...lostFields(merged.state)], [...lostFields(draft.state)]) &&
        sameValue(merged.draft, values)
    draft.state = merged.state
    if (left) {
        draft.left = { ...left, values: merged.draft }
        return
    }
    if (!place) return
    if (!isShown) show(place.form, values, merged)
    setFieldNotes(place.form.control, notesOf(merged.state, rules.computedOf))
    place.onChange()
}

/** The rows of the saves that are still lost. */
function openLostRows({ state, lostRows }: RecordDraft): [FormValues, readonly LostRow[]][] {
    const open = new Set(lostSaves(state))
    for (const written of [...lostRows.keys()]) if (!open.has(written)) lostRows.delete(written)
    return [...lostRows].filter(([, rows]) => rows.length > 0)
}

/** Reads the rows from the server. True when another person changed something there that the user did not see yet. */
async function readLost(draft: RecordDraft, lost: ReturnType<typeof openLostRows>) {
    const notes = () => {
        const rules = draft.place?.rules()
        return rules ? notesOf(draft.state, rules.computedOf) : {}
    }
    const before = notes()
    return readLostRows(
        lost.flatMap(([, rows]) => rows),
        async outcomes => {
            // The rows are in the store now, and a render brings them into the form
            await new Promise(resolve => setTimeout(resolve))
            if (draft.left) {
                const { values, computedOf } = draft.left
                const ofSaves = new Map(
                    lost.map(([written, rows]) => [
                        written,
                        new Map(rows.map(row => [row.id, outcomes.get(row) ?? 'changed'] as const)),
                    ])
                )
                const merged = noteOutcomes(draft.state, values, ofSaves, computedOf, Date.now())
                if (!merged) return true
                change(draft, () => merged)
                return false
            }
            change(draft, noteRead)
            return Object.entries(notes()).some(([field, note]) => !sameValue(note, before[field]))
        }
    )
}

function leave(draft: RecordDraft, { complete, computedOf }: Rules) {
    if (!draft.place) return
    const values = copyValues(valuesIn(draft.place.form, draft.state))
    draft.left = { values, complete, computedOf }
    draft.place = undefined
}

interface Input {
    form: Form
    /** The user, the host and the id of the record. */
    recordKey: string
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
    const { form, recordKey, values } = input
    const [reading, setReading] = useState<RecordDraft | null>(null)
    const [held, hold] = useState(() => startVisit(recordKey, values))
    const visit = held.recordKey === recordKey ? held : startVisit(recordKey, values)
    if (visit !== held) hold(visit)

    const latest = useRef(input)
    const shown = useRef<Visit | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

    /** At its limit, a save says nothing more about the live values, and no other event comes to tell it. */
    const waitForLimit = () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        const current = shown.current?.draft
        const at = current?.place && nextLimit(current.state)
        if (!current || at === undefined) return
        timer.current = setTimeout(
            () =>
                change(current, (state, draft, computedOf, now) =>
                    receive(state, draft, {}, computedOf, now)
                ),
            Math.max(at - Date.now(), 0)
        )
    }

    /** Puts the values of the record of `visit` in the form. */
    const enter = () => {
        const { draft } = visit
        const waiting = draft.left ? draft : draftsInSaves(recordKey).find(({ left }) => left)
        const place = { form, rules: () => latest.current, onChange: waitForLimit }
        if (!waiting?.left) {
            draft.place = place
            return
        }
        const { values: typed } = waiting.left
        Object.assign(waiting, { left: undefined, place })
        visit.draft = waiting
        const held = form.getValues()
        if (!sameValue(held, typed)) form.reset(filled(typed, Object.keys(held)))
        change(
            waiting,
            (state, now, computedOf, at) => receive(state, now, values, computedOf, at),
            true
        )
    }

    useLayoutEffect(
        () => () => {
            if (shown.current) leave(shown.current.draft, latest.current)
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )

    // An effect, because the form is a store outside React. It runs before the paint, so no frame shows an edit in the
    // row of another person. Each commit can bring new live values, so it has no dependencies.
    useLayoutEffect(() => {
        const rules = latest.current
        latest.current = input
        if (!input.isReady) return
        const before = shown.current
        shown.current = visit
        if (before && before !== visit) {
            // An edit of one record must never go into another one
            leave(before.draft, rules)
            visit.draft.state = startDraft(values)
            form.reset(filled(values, Object.keys(form.getValues())))
            setFieldNotes(form.control, {})
        }
        if (!visit.draft.place) enter()
        waitForLimit()
        const { live } = visit.draft.state
        if (Object.keys(values).every(key => key in live && sameValue(values[key], live[key])))
            return
        change(visit.draft, (state, draft, computedOf, now) =>
            receive(state, draft, values, computedOf, now)
        )
    })

    const typed = () => {
        const { left, place, state } = visit.draft
        return left?.values ?? valuesIn(place?.form ?? form, state)
    }
    /** What a save of the values `given` starts from. It knows the live values of this call, and none that come later. */
    const expected = () => {
        const { state } = visit.draft
        return (given: FormValues) => expectedValues(state, given, input.computedOf)
    }

    return {
        draft: () => visit.draft,
        /** What the user has in the form now, or had when the form went to another record. */
        typed,
        /** True when the server does not have the value of the user, also for a field that left the form. */
        isChanged: (field: string) => {
            const now = typed()
            return isOtherContent(now[field], expected()(now)[field])
        },
        /**
         * The fields of `values` that left the form with a change of the user, one time for each change. One that a save
         * on its way has is not lost yet.
         */
        newLostFields: (values: FormValues, fields: readonly string[]) => {
            const { draft } = visit
            const known = expected()(values)
            const sent = new Set(
                draft.state.saves
                    .filter(({ state }) => state === 'sent')
                    .flatMap(({ changes }) => changes.map(({ field }) => field))
            )
            const isLost = (key: string) =>
                !fields.includes(key) && !sent.has(key) && isOtherContent(values[key], known[key])
            const told = draft.toldLost
            draft.toldLost = Object.fromEntries(
                Object.entries(values).filter(([key]) => isLost(key))
            )
            return newKeysOf(draft.toldLost, told)
        },
        /** True when a save would write nothing, and no lost save is open. */
        isClean: () => {
            const { state } = visit.draft
            const now = typed()
            if (lostFields(state).size > 0) return false
            return Object.entries(state.base).every(([key, value]) => sameValue(now[key], value))
        },
        /**
         * Reads the rows of the lost saves from the server, before each plan after one. Undefined when there is none, so
         * that a plan reads the form in the same moment. After a lost save, the store can have an old row, and it sends
         * no update that is equal to it. It rejects when no answer comes.
         *
         * True when another person changed something that the user did not see yet: nothing may go out then.
         */
        readLost: () => {
            const { draft } = visit
            const lost = openLostRows(draft)
            if (lost.length === 0) return undefined
            const look = readLost(draft, lost)
            if (draft.place?.form !== form) return look
            setReading(draft)
            return look.finally(() => setReading(now => (now === draft ? null : now)))
        },
        /** True during `readLost`, which can take seconds: the Save button is off then. */
        isReading: reading === visit.draft,
        /** Ends the lost changes of the fields that no save sends. False when there is none. */
        endLost: (fields: ReadonlySet<string>) => {
            const { draft } = visit
            if (![...lostFields(draft.state)].some(field => fields.has(field))) return false
            change(draft, (state, values, computedOf, now) =>
                endLost(state, values, fields, computedOf, now)
            )
            return true
        },
        /** `typed` for `held`, which is what the form gives to its resolver. */
        read: (held: FormValues) => readFrom(held, visit.draft.state),
        /** True when this form does not show the draft: it left the record. */
        hasLeft: () => visit.draft.place?.form !== form,
        expected,
        possiblePositions: (field: string, live: Readonly<Record<string, number>>) =>
            possiblePositions(visit.draft.state, field, live),
        /** Runs `task` after the one before it, so that two plans never start from the same values. */
        inTurn: <T>(task: () => Promise<T>): Promise<T> => {
            const { draft } = visit
            const run = draft.turn ? draft.turn.then(task) : task()
            const turn = run
                .catch(() => {})
                .then(() => {
                    if (draft.turn === turn) draft.turn = null
                })
            draft.turn = turn
            return run
        },
        noteSent: (from: FormValues, sent: Sent) => {
            const { draft } = visit
            draft.state = noteSent(draft.state, from, sent, input.computedOf, Date.now())
            senders.set(sent.written, draft)
            draft.place?.onChange()
        },
        noteSaved: (written: FormValues) => {
            const sender = senders.get(written)
            if (!sender) return
            change(sender, (state, draft, computedOf, now) =>
                noteSaved(state, draft, written, computedOf, now)
            )
        },
        /**
         * With no `written`, each save of this record that is on its way failed. With `unknown_outcome` as the code of
         * `error`, no answer came, so the server can have the save.
         */
        noteFailed: (written?: FormValues, error?: unknown) => {
            const sender = written ? senders.get(written) : visit.draft
            if (!sender) return
            const isUnknown = hasCode('unknown_outcome')(error)
            if (isUnknown) {
                const open = sender.state.saves.filter(({ state }) => state === 'sent')
                for (const name of written ? [written] : open.map(s => s.written))
                    sender.lostRows.set(name, lostRowsOf(error))
            }
            const save = sender.state.saves.find(s => s.written === written && s.state !== 'saved')
            change(sender, (state, draft, computedOf, now) =>
                noteFailed(state, draft, written, computedOf, now, isUnknown)
            )
            const current = shown.current
            if (!save || !current || current.draft === sender) return
            if (current.recordKey !== sender.recordKey) return
            change(current.draft, (state, draft, computedOf, now) =>
                noteEarlierFailed(state, draft, save, computedOf, now)
            )
        },
        /** True for a save of a record that the form left: its error has no field on the screen. */
        isOfLeftRecord: (written: FormValues) => {
            const sender = senders.get(written)
            return sender !== undefined && sender.place?.form !== form
        },
    }
}
