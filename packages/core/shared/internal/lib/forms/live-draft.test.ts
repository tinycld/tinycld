import { planTableWrites, type TableWritePlan } from '@tinycld/core/shared/lib/forms/table-rows'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { describe, expect, it } from 'vitest'
import {
    ANSWERED_SAVE_MS,
    expectedValues,
    type LiveDraft,
    type Merged,
    noteFailed,
    noteSaved,
    noteSent,
    notesOf,
    receive,
    startDraft,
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

    save(isRefused: boolean) {
        const from = expectedValues(this.state, noneOf)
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

    answer() {
        const save = this.saves.find(s => s.isDone)
        if (!save) return
        this.saves = this.saves.filter(s => s !== save)
        const { state } = this
        const draft = { lines: this.draft }
        const note = save.isRefused ? noteFailed : noteSaved
        this.take(note(state, draft, save.written, noneOf, this.now))
        if (!this.isShownAtOnce) return
        // The store takes back a refused write, and still shows the ones on their way
        const open = this.saves.map(({ plan }) => plan)
        this.live = open.reduce((rows, plan) => written(rows, plan) ?? rows, this.server)
        this.show()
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
                    else if (what === 4) session.answer()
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
                const { lines } = expectedValues(session.state, noneOf)
                expect(sameValue(lines, session.draft)).toBe(true)
                expect(notesOf(session.state, noneOf), `${label}: no note is left`).toEqual({})
                expect(session.state.saves, `${label}: no save is left`).toEqual([])
            }
        })
})
