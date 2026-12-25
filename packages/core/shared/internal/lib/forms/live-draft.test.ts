import { planTableWrites, type TableWritePlan } from '@tinycld/core/shared/lib/forms/table-rows'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { describe, expect, it } from 'vitest'
import {
    ANSWERED_SAVE_MS,
    expectedValues,
    type LiveDraft,
    lostFields,
    lostSaves,
    type Merged,
    noteFailed,
    noteOutcomes,
    noteRead,
    noteSaved,
    noteSent,
    notesOf,
    type Outcome,
    receive,
    startDraft,
    UNANSWERED_SAVE_MS,
} from './live-draft'
import { sameValue } from './same-value'
import { rowsOf } from './sent-changes'

const NONE: ReadonlySet<string> = new Set()
const noneOf = () => NONE

/** Numbers from a seed (mulberry32), so a failure comes back. */
function randomOf(seed: number) {
    let state = seed
    return (below: number) => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) % below
    }
}

/** A stored row, with its place. */
type Stored = TableRow & { position: number }

/** The rows as a host reads them. */
const rowsIn = (stored: readonly Stored[]): TableRow[] =>
    [...stored]
        .sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : 1))
        .map(({ position, ...row }) => row)

/** The rows after the plan. Undefined when the database would refuse it: a second insert, or a write to no row. */
function written(stored: readonly Stored[], plan: TableWritePlan): Stored[] | undefined {
    const byId = new Map(stored.map(row => [row.id, row] as const))
    if (plan.insert.some(({ row }) => byId.has(row.id))) return undefined
    if (plan.remove.some(id => !byId.has(id))) return undefined
    for (const { id, cells, position } of plan.update) {
        const old = byId.get(id)
        if (!old) return undefined
        byId.set(id, { ...old, ...cells, position: position ?? old.position })
    }
    for (const { row, position } of plan.insert) byId.set(row.id, { ...row, position })
    for (const id of plan.remove) byId.delete(id)
    return [...byId.values()]
}

interface OpenSave {
    written: { lines: TableRow[] }
    plan: TableWritePlan
    isDone: boolean
    isRefused: boolean
}

/** One form, the database, and the live rows between them, with one step at a time in a random order. */
class Session {
    server: Stored[] = ['a', 'b', 'c'].map((id, position) => ({ id, qty: 0, note: 0, position }))
    live = this.server
    draft = rowsIn(this.live)
    state: LiveDraft = startDraft({ lines: this.draft })
    saves: OpenSave[] = []
    /** What the user typed last in each row that the user did not remove. */
    typed = new Map<string, unknown>()
    removed = new Set<string>()
    count = 0
    now = 0

    constructor(
        readonly random: (below: number) => number,
        /** The store shows a write at once, and takes no rows of the server until its answer. */
        readonly isShownAtOnce: boolean
    ) {}

    take({ state, draft }: Merged) {
        this.state = state
        this.draft = rowsOf(draft.lines) ?? []
    }

    show() {
        const { state, draft } = this
        this.take(receive(state, { lines: draft }, { lines: rowsIn(this.live) }, noneOf, this.now))
    }

    type() {
        const at = this.random(this.draft.length + 1)
        const what = this.random(4)
        this.count++
        if (what === 0) {
            const row = { id: `u${this.count}`, qty: this.count, note: 0 }
            this.draft = [...this.draft.slice(0, at), row, ...this.draft.slice(at)]
            this.typed.set(row.id, row.qty)
        } else if (what === 1 && this.draft[at]) {
            const { id } = this.draft[at]
            this.draft = this.draft.filter(row => row.id !== id)
            this.typed.delete(id)
            this.removed.add(id)
        } else if (this.draft[at]) {
            const row = { ...this.draft[at], qty: this.count }
            this.draft = this.draft.map((old, i) => (i === at ? row : old))
            this.typed.set(row.id, row.qty)
        }
    }

    /** Before a save, the store reads the rows of the lost writes. */
    read() {
        if (lostSaves(this.state).length === 0) return
        this.live = this.withOpenSaves()
        this.show()
        this.take(noteRead(this.state, { lines: this.draft }, noneOf, this.now))
    }

    save(isRefused: boolean) {
        this.read()
        const from = expectedValues(this.state, { lines: this.draft }, noneOf)
        if (sameValue(from.lines, this.draft)) return
        const plan = planTableWrites(rowsOf(from.lines) ?? [], this.draft, [])
        for (const { cells } of plan.update) expect(Object.keys(cells)).not.toContain('note')
        for (const id of plan.remove) expect([...this.removed]).toContain(id)
        const sent = { lines: this.draft }
        this.state = noteSent(this.state, from, { written: sent, values: sent }, noneOf, this.now)
        this.saves.push({ written: sent, plan, isDone: false, isRefused })
        if (!this.isShownAtOnce) return
        this.live = written(this.live, plan) ?? this.live
        this.show()
    }

    /** The database takes the next save. The form does not know it yet. */
    commit() {
        const save = this.saves.find(s => !s.isDone)
        if (!save) return
        const next = save.isRefused ? undefined : written(this.server, save.plan)
        save.isDone = true
        save.isRefused = next === undefined
        this.server = next ?? this.server
    }

    /** With `isLost`, the form learns only that no answer came. */
    answer(isLost = false) {
        const save = this.saves.find(s => s.isDone)
        if (!save) return
        this.saves = this.saves.filter(s => s !== save)
        const { state, now } = this
        const draft = { lines: this.draft }
        if (isLost) this.take(noteFailed(state, draft, save.written, noneOf, now, true))
        else {
            const note = save.isRefused ? noteFailed : noteSaved
            this.take(note(state, draft, save.written, noneOf, now))
        }
        if (this.isShownAtOnce) {
            // The store takes back a refused write, and still shows the ones on their way
            this.live = this.withOpenSaves()
            this.show()
        }
        if (!isLost) return
        // The timer of the form, before the user can do anything
        this.now += 2
        this.show()
    }

    /** The rows of the server, as the store shows them. */
    withOpenSaves() {
        const open = this.isShownAtOnce ? this.saves.map(({ plan }) => plan) : []
        return open.reduce((rows, plan) => written(rows, plan) ?? rows, this.server)
    }

    deliver() {
        if (this.isShownAtOnce && this.saves.length > 0) return
        this.live = this.server
        this.show()
    }

    /** Another person writes a cell that the user never writes, or a row that the user never touched. */
    other() {
        const at = this.random(this.server.length + 1)
        this.count++
        const row = this.server[at]
        const what = this.random(4)
        if (!row || what === 0) {
            const position = this.server.length
            const added = { id: `o${this.count}`, qty: 0, note: this.count, position }
            this.server = [...this.server, added]
        } else if (what === 1 && !this.typed.has(row.id)) {
            this.server = this.server.filter(r => r !== row)
        } else {
            this.server = this.server.map(r => (r === row ? { ...r, note: this.count } : r))
        }
    }

    settle() {
        while (this.saves.length > 0) {
            this.commit()
            this.answer()
        }
        this.deliver()
    }
}

describe('one value after a lost answer', () => {
    const OLD = { name: 'old' }
    const SENT = { name: 'sent' }
    /** The save of `SENT` got no answer, and the user typed `draft` then. */
    function lost(draft: { name: string }) {
        const sent = noteSent(startDraft(OLD), OLD, { written: SENT, values: SENT }, noneOf, 0)
        const { state } = noteFailed(sent, SENT, SENT, noneOf, 1, true)
        return receive(state, draft, OLD, noneOf, 10)
    }
    const startOf = ({ state, draft }: Merged) => expectedValues(state, draft, noneOf)

    it('the old value is a change, and no time ends that', () => {
        const { state } = lost(OLD)
        const late = receive(state, OLD, OLD, noneOf, 10 * ANSWERED_SAVE_MS)
        expect([...lostFields(late.state)]).toEqual(['name'])
        expect(startOf(late)).toEqual(SENT)
    })

    it('the old value stays when the row with the sent value comes, with no note', () => {
        const came = receive(lost(OLD).state, OLD, SENT, noneOf, 20)
        expect(came.draft).toEqual(OLD)
        expect(startOf(came)).toEqual(SENT)
        expect(notesOf(came.state, noneOf)).toEqual({})
        expect(lostFields(came.state).size).toBe(0)
    })

    it('the sent value is no change when the row comes with it', () => {
        const came = receive(lost(SENT).state, SENT, SENT, noneOf, 20)
        expect(came.draft).toEqual(SENT)
        expect(startOf(came)).toEqual(SENT)
        expect(lostFields(came.state).size).toBe(0)
    })

    it('a save of the old value that succeeds ends it', () => {
        const typed = lost(OLD)
        const again = { ...OLD }
        const change = { written: again, values: again }
        const sent = noteSent(typed.state, startOf(typed), change, noneOf, 20)
        const saved = noteSaved(sent, OLD, again, noneOf, 21)
        const shown = receive(saved.state, saved.draft, OLD, noneOf, 22)
        expect(shown.draft).toEqual(OLD)
        expect(startOf(shown)).toEqual(OLD)
        expect(lostFields(shown.state).size).toBe(0)
    })

    it('the value of another person gives a note, and the typed value stays', () => {
        const other = receive(lost(OLD).state, OLD, { name: 'other' }, noneOf, 20)
        expect(other.draft).toEqual(OLD)
        expect(Object.keys(notesOf(other.state, noneOf))).toEqual(['name'])
    })
})

describe('the lost saves of a draft that no form shows', () => {
    const OLD = { name: 'old', lines: [{ id: 'a', qty: 1 }] }
    const added = { id: 'b', qty: 2 }
    const FIRST = { name: 'first', lines: [...OLD.lines, added] }
    const SECOND = { name: 'second' }

    /** Two saves got no answer: a name with a new line, and another name. */
    function lostTwo() {
        const draft = { ...FIRST, ...SECOND }
        const one = noteSent(startDraft(OLD), OLD, { written: FIRST, values: FIRST }, noneOf, 0)
        const lost = noteFailed(one, FIRST, FIRST, noneOf, 1, true)
        const sent = { written: SECOND, values: SECOND }
        const known = expectedValues(lost.state, draft, noneOf)
        const two = noteSent(lost.state, { ...known, name: 'old' }, sent, noneOf, 2)
        return noteFailed(two, draft, SECOND, noneOf, 3, true)
    }
    /** `w1` is the record itself. */
    const outcomes = (record: Outcome, line: Outcome, second: Outcome) =>
        new Map([
            [
                FIRST,
                new Map([
                    ['w1', record],
                    ['b', line],
                ]),
            ],
            [SECOND, new Map([['w1', second]])],
        ])
    const startAfter = (record: Outcome, line: Outcome, second: Outcome) => {
        const { state, draft } = lostTwo()
        const merged = noteOutcomes(state, draft, outcomes(record, line, second), noneOf, 4)
        return merged && expectedValues(merged.state, merged.draft, noneOf)
    }

    it('the next save starts from what the server took of each one', () => {
        expect(startAfter('taken', 'taken', 'notTaken')).toEqual(FIRST)
        expect(startAfter('notTaken', 'notTaken', 'notTaken')).toEqual(OLD)
    })

    it('the change of an own later save is not one of another person', () => {
        expect(startAfter('changed', 'taken', 'taken')).toEqual({ ...FIRST, ...SECOND })
    })

    it('a change of another person stops all', () => {
        expect(startAfter('changed', 'taken', 'changed')).toBeNull()
        expect(startAfter('taken', 'changed', 'taken')).toBeNull()
    })
})

it('a lost answer ends when a later save of the same value expires', () => {
    const [old, sent] = [{ name: 'old' }, { name: 'sent' }]
    const again = { ...sent }
    const first = noteSent(startDraft(old), old, { written: sent, values: sent }, noneOf, 0)
    const lost = noteFailed(first, sent, sent, noneOf, 1, true)
    const known = expectedValues(lost.state, sent, noneOf)
    const second = noteSent(lost.state, known, { written: again, values: again }, noneOf, 2)
    const came = receive(second, sent, sent, noneOf, 3)
    const over = receive(came.state, came.draft, sent, noneOf, UNANSWERED_SAVE_MS + 3)
    expect(lostFields(over.state).size).toBe(0)
})

it('a value that another person sets back to the first one during a save with no answer gets a note', () => {
    const [empty, mine] = [{ name: '' }, { name: 'mine' }]
    const theirs = receive(startDraft(empty), mine, { name: 'theirs' }, noneOf, 0)
    const known = expectedValues(theirs.state, mine, noneOf)
    const sent = noteSent(theirs.state, known, { written: mine, values: mine }, noneOf, 1)
    const back = receive(sent, mine, empty, noneOf, 2)
    const over = receive(back.state, back.draft, empty, noneOf, UNANSWERED_SAVE_MS + 2)
    expect(over.draft).toEqual(mine)
    expect(Object.keys(notesOf(over.state, noneOf))).toEqual(['name'])
})

describe('a form over live rows', () => {
    for (const isShownAtOnce of [true, false])
        it(`loses no edit and writes each one time, with a store that shows a write ${isShownAtOnce ? 'at once' : 'when it is done'}`, () => {
            for (let seed = 1; seed <= 400; seed++) {
                const random = randomOf(seed)
                const session = new Session(random, isShownAtOnce)
                for (let step = 0; step < 25; step++) {
                    const what = random(7)
                    if (what < 2) session.type()
                    else if (what === 2) session.save(random(4) === 0)
                    else if (what === 3) session.commit()
                    else if (what === 4) session.answer(random(4) === 0)
                    else if (what === 5) session.deliver()
                    else session.other()
                }
                const label = `seed ${seed}`
                session.settle()
                // A refused save, or a write to a row that another person removed, needs one more
                for (let i = 0; i < 2; i++) {
                    session.now += ANSWERED_SAVE_MS + 1
                    session.show()
                    session.save(false)
                    session.settle()
                }
                const rows = new Map(rowsIn(session.server).map(row => [row.id, row] as const))
                for (const [id, qty] of session.typed)
                    expect(rows.get(id)?.qty, `${label}: the edit of ${id}`).toBe(qty)
                for (const id of session.removed)
                    expect(rows.has(id), `${label}: the removed row ${id}`).toBe(false)
                const inForm = new Map(session.draft.map(row => [row.id, row] as const))
                expect(inForm, `${label}: the form shows the server`).toEqual(rows)
                const { lines } = expectedValues(session.state, { lines: session.draft }, noneOf)
                expect(sameValue(lines, session.draft)).toBe(true)
                expect(notesOf(session.state, noneOf), `${label}: no note is left`).toEqual({})
                expect(session.state.saves, `${label}: no save is left`).toEqual([])
            }
        })
})
