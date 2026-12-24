import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { changedCells, mergeRows } from '@tinycld/core/shared/lib/forms/merge-rows'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { sameValue } from './same-value'
import {
    changesOf,
    inOrder,
    inverseOf,
    rowKeyOf,
    rowsOf,
    type SentChange,
    showsChange,
    startingFrom,
    targetOf,
    withChange,
    withChanges,
} from './sent-changes'

/**
 * How long a save counts as on its way when nobody tells how it ended. The client of the database answers each write in
 * 60 s; the rest is for an upload before the write.
 */
export const UNANSWERED_SAVE_MS = 5 * 60_000

/**
 * How long the live values can be behind the answer to a save. After it they are the truth: another person can have
 * undone the save before the live values ever had it.
 */
export const ANSWERED_SAVE_MS = 30_000

/** Positions of rows, by field and then by the id of the row. */
export type Positions = Record<string, ReadonlyMap<string, number>>

/** What `patch` gave to the host. */
export interface Sent {
    /** The object that names the save. */
    written: FormValues
    /** The same values, with each table row complete. */
    values: FormValues
    /** The positions that the save writes. */
    positions?: Positions
}

interface Save {
    /** The object that `patch` gave to the host: it names the save. */
    written: FormValues
    changes: readonly SentChange[]
    positions: Positions
    /**
     * `sent`: the store can show the changes and take them back, so they stay changes of the user.
     * `failed`: the same, until the store took them back.
     * `saved`: the server has them, so live values without them are only late.
     * `expired`: no answer came in time, so the live values say what the server has. It stays for a late refusal.
     */
    state: 'sent' | 'failed' | 'saved' | 'expired'
    /** The time of the save, and then of its answer. */
    at: number
}

/** What a form over a live record must remember between two values of the record. The draft itself is in the form. */
export interface LiveDraft {
    /** The last values of the record that were merged, as the store gave them. */
    live: FormValues
    /** What the user's draft is compared with: `live` with each late save, and without each save on its way. */
    base: FormValues
    /** The values that the user changed. It differs from `base` only where another person changed the same thing. */
    origin: FormValues
    saves: readonly Save[]
}

/** A state, and the values that the form must have with it. */
export interface Merged {
    state: LiveDraft
    draft: FormValues
}

/** The computed cells of a table field. */
export type ComputedCells = (field: string) => ReadonlySet<string>

export const startDraft = (live: FormValues): LiveDraft => ({
    live,
    base: live,
    origin: live,
    saves: [],
})

/** The values that the server has, as far as the form knows: a save that the store shows already counts. */
export function knownValues({ live, saves }: LiveDraft): FormValues {
    return withChanges(
        saves.filter(save => save.state === 'saved').flatMap(save => save.changes),
        live
    )
}

/**
 * What the next save starts from: `knownValues`, with the rows that a save on its way inserts and removes. A cell can be
 * written two times, but a second insert of a row is an error or a second row.
 */
export function expectedValues({ live, saves }: LiveDraft, computedOf: ComputedCells): FormValues {
    const changes = saves.flatMap(save => {
        if (save.state === 'saved') return save.changes
        if (save.state !== 'sent') return []
        return save.changes.filter(({ kind }) => kind === 'insert' || kind === 'remove')
    })
    // The store can still show a refused save, and the server does not have it
    const failed = saves.filter(({ state }) => state === 'failed')
    const taken = withoutUnanswered(failed, live)
    // A changed cell does not name the computed cells that followed from it, so nobody knows them now
    for (const change of failed.flatMap(save => save.changes)) {
        const rows = change.kind === 'cell' ? rowsOf(taken[change.field]) : undefined
        if (change.kind !== 'cell' || !rows) continue
        const computed = computedOf(change.field)
        taken[change.field] = rows.map(row =>
            row.id === change.row ? withoutCells(row, computed) : row
        )
    }
    return withChanges(changes, taken)
}

const withoutCells = ({ id, ...cells }: TableRow, keys: ReadonlySet<string>): TableRow => ({
    ...Object.fromEntries(Object.entries(cells).filter(([key]) => !keys.has(key))),
    id,
})

/**
 * Each position that a row of `field` can have in the database now: the live one, and those of the saves that the live
 * rows can lack. A plan writes the position of a row when one of them is wrong.
 */
export function possiblePositions(
    { saves }: LiveDraft,
    field: string,
    live: Readonly<Record<string, number>>
): Map<string, number[]> {
    const out = new Map<string, number[]>()
    const sent = saves
        .filter(({ state }) => state !== 'expired')
        .flatMap(save => [...(save.positions[field] ?? [])])
    for (const [id, position] of [...Object.entries(live), ...sent])
        out.set(id, [...(out.get(id) ?? []), position])
    return out
}

/** The time of the next limit of a save. At that time, `receive` with the same live values can change the form. */
export function nextLimit({ saves }: LiveDraft): number | undefined {
    const limits = saves
        .filter(({ state }) => state !== 'expired')
        .map(save => save.at + limitOf(save))
    return limits.length > 0 ? Math.min(...limits) + 1 : undefined
}

const limitOf = ({ state }: Save) => (state === 'sent' ? UNANSWERED_SAVE_MS : ANSWERED_SAVE_MS)

/** True for a changed cell of a row that a save on its way inserts: the live rows cannot have the row yet. */
function isOfUnansweredRow(change: SentChange, saves: readonly Save[]): boolean {
    if (change.kind !== 'cell') return false
    return saves.some(
        ({ state, changes }) =>
            state === 'sent' &&
            changes.some(
                c => c.kind === 'insert' && c.field === change.field && c.row.id === change.row
            )
    )
}

/**
 * The saves without the refused inserts whose row another person put back: the live row is that person's row, not the
 * one that the store still shows for the save. Only a row that was there before can be put back.
 */
function withoutRefusedRows(
    { origin, saves }: LiveDraft,
    live: FormValues,
    computedOf: ComputedCells
): Save[] {
    const rowIn = (values: FormValues, field: string, id: string) =>
        rowsOf(values[field])?.find(row => row.id === id)
    return saves.map(save => {
        if (save.state !== 'failed') return save
        const theirs = new Set<string>()
        for (const change of save.changes) {
            if (change.kind !== 'insert' || !rowIn(origin, change.field, change.row.id)) continue
            const row = rowIn(live, change.field, change.row.id)
            if (!row) continue
            const key = rowKeyOf(change)
            const cells = changedCells(change.row, row, computedOf(change.field))
            const isMine = (cell: string, value: unknown) =>
                save.changes.some(
                    c =>
                        c.kind === 'cell' &&
                        rowKeyOf(c) === key &&
                        c.cell === cell &&
                        sameValue(c.to, value)
                )
            if (Object.entries(cells).some(([cell, value]) => !isMine(cell, value))) theirs.add(key)
        }
        return { ...save, changes: save.changes.filter(c => !theirs.has(rowKeyOf(c))) }
    })
}

/** Drops each save, and each change of one, that says nothing more about the live values. */
function openSaves(saves: readonly Save[], live: FormValues, now: number): Save[] {
    // A save starts from the result of the one before it, so each one is laid over the live values before the next
    const values = { ...live }
    const out: Save[] = []
    for (const save of saves) {
        const isOver = now - save.at > limitOf(save)
        if (save.state === 'expired' || (isOver && save.state === 'sent')) {
            out.push({ ...save, state: 'expired' })
            continue
        }
        if (isOver) continue
        if (save.state === 'saved') {
            const late = save.changes.filter(change => {
                if (isOfUnansweredRow(change, saves)) return true
                const value = values[change.field]
                // An order of rows that are gone can show both
                const isLate = showsChange(inverseOf(change), value) && !showsChange(change, value)
                if (!isLate) return false
                values[change.field] = withChange(change, values[change.field])
                return true
            })
            if (late.length > 0) out.push({ ...save, changes: late })
            continue
        }
        const isShown = save.changes.some(change => showsChange(change, values[change.field]))
        if (save.state === 'sent' || isShown) out.push(save)
    }
    // Late saves that together change nothing (a value that went back) must not hide what another person writes next
    return out.flatMap(save => {
        if (save.state !== 'saved') return [save]
        const changes = save.changes.filter(
            c => isOfUnansweredRow(c, saves) || !sameValue(values[c.field], live[c.field])
        )
        return changes.length > 0 ? [{ ...save, changes }] : []
    })
}

/** `values` without the changes that the store shows, but that the server did not take yet. */
function withoutUnanswered(saves: readonly Save[], values: FormValues): FormValues {
    const out = { ...values }
    for (const save of [...saves].reverse()) {
        if (save.state === 'saved' || save.state === 'expired') continue
        for (const back of inOrder(save.changes.map(inverseOf))) {
            const isShown = showsChange(inverseOf(back), out[back.field])
            if (isShown) out[back.field] = withChange(back, out[back.field])
        }
    }
    return out
}

function mergeField(
    base: unknown,
    origin: unknown,
    draft: unknown,
    live: unknown,
    computed: ReadonlySet<string>,
    adding: ReadonlySet<string>
): { value: unknown; origin: unknown } {
    if (sameValue(draft, live)) return { value: draft, origin: live }
    if (sameValue(draft, base)) return { value: live, origin: live }
    // Also when the live rows did not change: an answer can end the edit of a row that another person removed
    const rows = {
        base: rowsOf(base),
        origin: rowsOf(origin),
        draft: rowsOf(draft),
        live: rowsOf(live),
    }
    if (rows.base && rows.origin && rows.draft && rows.live) {
        const merged = mergeRows({
            base: rows.base,
            origin: rows.origin,
            draft: rows.draft,
            live: rows.live,
            computed,
            adding,
        })
        // No value and a list with no rows are the same rows, and the user did not change one into the other
        const isLive = sameValue(merged.rows, rows.live)
        return { value: isLive ? live : merged.rows, origin: merged.origin }
    }
    return { value: draft, origin }
}

const sentChanges = (saves: readonly Save[]) =>
    saves.filter(({ state }) => state === 'sent').flatMap(({ changes }) => changes)

/** The rows of `field` that a save on its way inserts. */
const addedRows = (saves: readonly Save[], field: string) =>
    new Set(
        sentChanges(saves).flatMap(change =>
            change.kind === 'insert' && change.field === field ? [change.row.id] : []
        )
    )

/** Takes new live values into the form. */
export function receive(
    state: LiveDraft,
    draft: FormValues,
    given: FormValues,
    computedOf: ComputedCells,
    now: number
): Merged {
    const live = { ...state.live, ...given }
    const saves = openSaves(withoutRefusedRows(state, live, computedOf), live, now)
    const next = { ...state, live, saves }
    const base = withoutUnanswered(saves, knownValues(next))
    const origin: FormValues = {}
    const values = { ...draft }
    for (const field of Object.keys(base)) {
        const merged = mergeField(
            state.base[field],
            state.origin[field],
            draft[field],
            base[field],
            computedOf(field),
            addedRows(saves, field)
        )
        values[field] = merged.value
        origin[field] = merged.origin
    }
    const merged = { ...next, base, origin, saves: withoutOldCells(saves, draft, values) }
    return { state: merged, draft: values }
}

/**
 * The saves without the cells of each row that came into the form now. The user changed the cell, saved it and removed
 * the row, so the row that another person added again has no edit of the user, and the answer must not make one.
 */
function withoutOldCells(saves: readonly Save[], before: FormValues, after: FormValues): Save[] {
    const isIn = (values: FormValues, field: string, id: string) =>
        rowsOf(values[field])?.some(row => row.id === id) ?? false
    const isOld = (c: SentChange) =>
        c.kind === 'cell' && isIn(after, c.field, c.row) && !isIn(before, c.field, c.row)
    return saves.map(save => {
        if (save.state === 'saved') return save
        return { ...save, changes: save.changes.filter(change => !isOld(change)) }
    })
}

/** Notes that the host got a save, which starts from `from`. */
export function noteSent(
    state: LiveDraft,
    from: FormValues,
    sent: Sent,
    computedOf: ComputedCells,
    now: number
): LiveDraft {
    return { ...state, saves: [...state.saves, sentSave(from, sent, computedOf, now)] }
}

function sentSave(from: FormValues, sent: Sent, computedOf: ComputedCells, now: number): Save {
    const { written, values, positions = {} } = sent
    const changes = Object.keys(values).flatMap(field =>
        changesOf(field, from[field], values[field], computedOf(field))
    )
    return { written, changes, positions, state: 'sent', at: now }
}

/** A change of a later save, which now starts from what the server took. None when it took the same. */
function after(taken: ReadonlyMap<string, SentChange>, change: SentChange): SentChange[] {
    const before = taken.get(targetOf(change))
    if (!before || !('to' in before) || !('to' in change) || before.kind !== change.kind)
        return [change]
    if (sameValue(before.to, change.to)) return []
    return [startingFrom(change, before.to)]
}

/** The server has the save that `written` names. */
export function noteSaved(
    state: LiveDraft,
    draft: FormValues,
    written: FormValues,
    computedOf: ComputedCells,
    now: number
): Merged {
    const save = state.saves.find(s => s.written === written && s.state !== 'saved')
    // A save of another record, or one whose time was over: nobody knows from which values it started, so to build it
    // again from the values of now would remove the rows of another record
    if (!save) return { state, draft }
    if (save.state === 'expired')
        return { state: { ...state, saves: state.saves.filter(s => s !== save) }, draft }
    const at = state.saves.indexOf(save)
    const targets = new Map(save.changes.map(change => [targetOf(change), change] as const))
    const saves = state.saves.flatMap((other, i) => {
        if (other === save) return []
        // An earlier save that never got an answer must not take back what this one wrote
        if (i < at) {
            if (other.state === 'saved') return [other]
            const isOpen = (c: SentChange) => !targets.has(targetOf(c)) && !targets.has(rowKeyOf(c))
            return [{ ...other, changes: other.changes.filter(isOpen) }]
        }
        return [{ ...other, changes: other.changes.flatMap(c => after(targets, c)) }]
    })
    saves.splice(at, 0, { ...save, state: 'saved', at: now })
    // Also the later saves that have their answer: they start from the result of this one
    const landed = saves
        .slice(at)
        .filter(({ state }) => state === 'saved')
        .flatMap(({ changes }) => changes)
    const next: LiveDraft = {
        ...state,
        saves,
        // What the user has now started from these values, also where another person changed the same thing
        base: withChanges(landed, state.base),
        origin: withChanges(landed, state.origin),
    }
    return receive(next, draft, next.live, computedOf, now)
}

/** True when the user has no newer edit of what the change is about: `base` and `draft` have the same there. */
function isUntouched(change: SentChange, base: FormValues, draft: FormValues): boolean {
    const [before, now] = [base[change.field], draft[change.field]]
    if (change.kind === 'value') return sameValue(before, now)
    if (change.kind === 'order')
        return showsChange({ ...change, to: rowsOf(before)?.map(({ id }) => id) ?? [] }, now)
    const row = change.kind === 'cell' ? change.row : change.row.id
    const [old, own] = [before, now].map(value => rowsOf(value)?.find(({ id }) => id === row))
    if (!old || !own) return !old === !own
    // A cell that the user typed in an added row is lost when the row goes
    if (change.kind === 'insert') return sameValue(old, own)
    return change.kind !== 'cell' || sameValue(old[change.cell], own[change.cell])
}

/** Makes a save on its way again of an expired one. Its changes are edits again, unless something newer took their place. */
function reopened(state: LiveDraft, draft: FormValues, save: Save, now: number): Merged {
    const later = state.saves.slice(state.saves.indexOf(save) + 1).flatMap(({ changes }) => changes)
    const taken = new Set(later.map(targetOf))
    const changes = save.changes.filter(c => !taken.has(targetOf(c)) && !taken.has(rowKeyOf(c)))
    const open: Save = { ...save, changes, state: 'sent', at: now }
    const back = changes.filter(
        c => !showsChange(c, draft[c.field]) && isUntouched(c, state.base, draft)
    )
    return {
        state: {
            ...state,
            base: withoutUnanswered([open], state.base),
            origin: withoutUnanswered([open], state.origin),
            saves: state.saves.map(s => (s === save ? open : s)),
        },
        draft: withChanges(back, draft),
    }
}

/**
 * The server refused `written`, or each save on its way. The changes are still in the form.
 *
 * With `isUnknown`, no answer came, so the server can have the save. Its limit is then over with the next change of the
 * live values, or a moment later: by then the store took the save back, and what it still shows is what the server has.
 */
export function noteFailed(
    state: LiveDraft,
    draft: FormValues,
    written: FormValues | undefined,
    computedOf: ComputedCells,
    now: number,
    isUnknown = false
): Merged {
    const named = written && state.saves.find(save => save.written === written)
    if (written && !named) return { state, draft }
    if (named?.state === 'expired') {
        const again = reopened(state, draft, named, now)
        return noteFailed(again.state, again.draft, written, computedOf, now, isUnknown)
    }
    // The server has no row of a failed insert, so each later change of such a row fails with it. The store can still
    // show the change, so the failed save has it from now on.
    const missing = new Map<string, SentChange[]>()
    const at = isUnknown ? now - ANSWERED_SAVE_MS : now
    const answered = state.saves.map(save => {
        const changes = save.changes.filter(change => {
            const lost = missing.get(rowKeyOf(change))
            if (change.kind === 'cell') lost?.push(change)
            return !lost
        })
        const isFailed = save.state === 'sent' && (!written || save.written === written)
        if (!isFailed) return { ...save, changes }
        for (const c of changes) if (c.kind === 'insert') missing.set(rowKeyOf(c), [])
        return { ...save, changes, state: 'failed' as const, at }
    })
    const withLost = (change: SentChange) =>
        change.kind === 'insert' ? [change, ...(missing.get(rowKeyOf(change)) ?? [])] : [change]
    const saves = answered.map(save =>
        save.state === 'failed' ? { ...save, changes: save.changes.flatMap(withLost) } : save
    )
    return receive({ ...state, saves }, draft, state.live, computedOf, now)
}

/**
 * The server refused a save of an earlier visit to the record. This visit can have started from its values, because the
 * store showed them. The server never had them, so it is no change of another person when they go.
 */
export function noteEarlierFailed(
    state: LiveDraft,
    draft: FormValues,
    earlier: Save,
    computedOf: ComputedCells,
    now: number
): Merged {
    const failed: Save = { ...earlier, state: 'failed', at: now }
    const untouched = earlier.changes.filter(c => isUntouched(c, state.base, draft))
    const next: LiveDraft = {
        ...state,
        base: withoutUnanswered([failed], state.base),
        origin: withoutUnanswered([failed], state.origin),
        saves: [failed, ...state.saves],
    }
    const values = withoutUnanswered([{ ...failed, changes: untouched }], draft)
    return receive(next, values, next.live, computedOf, now)
}

/** What another person did to a field that the user changed too. */
export interface FieldNotes {
    /** A field with one value: the other value. */
    theirs?: { value: unknown }
    /** A field with rows: the other values, by the id of the row and the cell. The form can lack such a row: the user removed it. */
    cells: Record<string, Record<string, unknown>>
    /** The rows that another person removed. */
    goneRows: string[]
}

function rowNotes(origin: TableRow[], base: TableRow[], computed: ReadonlySet<string>): FieldNotes {
    const now = new Map(base.map(row => [row.id, row] as const))
    const notes: FieldNotes = { cells: {}, goneRows: [] }
    for (const row of origin) {
        const theirs = now.get(row.id)
        if (!theirs) {
            notes.goneRows.push(row.id)
            continue
        }
        const cells = changedCells(row, theirs, computed)
        if (Object.keys(cells).length > 0) notes.cells[row.id] = cells
    }
    return notes
}

/** The changes that end a note: a new value over the other one, and a row that another person removed added again. */
const NOTED: ReadonlySet<SentChange['kind']> = new Set(['value', 'cell', 'insert'])

/**
 * The notes of each field that has one. A value that a save on its way overwrites has none until the answer: the server
 * can store another form of what the user typed, and that is not a change of another person.
 */
export function notesOf(
    { base, origin, saves }: LiveDraft,
    computedOf: ComputedCells
): Record<string, FieldNotes> {
    const sent = sentChanges(saves)
    const out: Record<string, FieldNotes> = {}
    for (const field of Object.keys(base)) {
        if (sameValue(base[field], origin[field])) continue
        const values = { [field]: origin[field] }
        const mine = sent.filter(c => c.field === field && NOTED.has(c.kind))
        const before = withChanges(mine, values)[field]
        const now = withChanges(mine, { [field]: base[field] })[field]
        if (sameValue(before, now)) continue
        const [rows, theirs] = [rowsOf(before), rowsOf(now)]
        if (!rows || !theirs) {
            out[field] = { theirs: { value: now }, cells: {}, goneRows: [] }
            continue
        }
        const notes = rowNotes(rows, theirs, computedOf(field))
        if (notes.goneRows.length > 0 || Object.keys(notes.cells).length > 0) out[field] = notes
    }
    return out
}
