import { describe, expect, it } from 'vitest'
import { mergeRows, type RowMergeInput } from './merge-rows'
import type { TableRow } from './values'

const COMPUTED = new Set(['amount'])
const row = (id: string, qty = 1, more: Record<string, unknown> = {}): TableRow => ({
    id,
    qty,
    note: '',
    ...more,
})
const [a, b, c, n, u] = ['a', 'b', 'c', 'n', 'u'].map(id => row(id))
const ids = (rows: readonly TableRow[]) => rows.map(r => r.id).join('')

/** A first merge: the draft started from `base`. */
const merge = (base: TableRow[], draft: TableRow[], live: TableRow[], origin = base) =>
    mergeRows({ base, origin, draft, live, computed: COMPUTED })

describe('the cells of a row', () => {
    it('a cell that the user did not change takes the live value, and one that the user changed stays', () => {
        const merged = merge([a], [{ ...a, qty: 3 }], [{ ...a, note: 'theirs' }])
        expect(merged.rows).toEqual([row('a', 3, { note: 'theirs' })])
        expect(merged.origin).toEqual([row('a', 1, { note: 'theirs' })])
    })

    it('a cell that both changed keeps the value of the user, and origin keeps the first value', () => {
        const merged = merge([a], [{ ...a, qty: 3 }], [{ ...a, qty: 7 }])
        expect(merged.rows[0].qty).toBe(3)
        expect(merged.origin[0].qty).toBe(1)
    })

    it('a cell that both changed to the same value is clean', () => {
        const merged = merge([a], [{ ...a, qty: 7 }], [{ ...a, qty: 7 }])
        expect(merged).toEqual({ rows: [row('a', 7)], origin: [row('a', 7)] })
    })

    it('the first value, typed over the value of another person, is a change', () => {
        // base is the live value 7, and the user typed the 1 of before
        const merged = merge([row('a', 7)], [a], [row('a', 8)], [a])
        expect(merged.rows[0].qty).toBe(1)
    })

    it('a computed cell is of the engine: it is never a change', () => {
        const stored = { ...a, amount: 5 }
        const edited = { ...a, amount: 6 }
        expect(merge([stored], [edited], [{ ...a, amount: 9 }]).rows).toEqual([{ ...a, amount: 9 }])
        expect(merge([stored], [edited], []).rows).toEqual([])
    })
})

describe('rows that come and go', () => {
    it('a new row of another person comes in at its place in the live order', () => {
        expect(ids(merge([a, b], [{ ...a, qty: 3 }, b], [n, a, b]).rows)).toBe('nab')
        expect(ids(merge([a, b], [{ ...a, qty: 3 }, b], [a, n, b]).rows)).toBe('anb')
    })

    it('a new row of the user stays after the row that it followed', () => {
        expect(ids(merge([a, b], [a, u, b], [n, a, c, b]).rows)).toBe('naucb')
        expect(ids(merge([a, b], [u, a, b], [n, a, b]).rows)).toBe('unab')
        // Its neighbour went away, so it follows the row before that one
        expect(ids(merge([a, b], [a, b, u], [a, n]).rows)).toBe('aun')
    })

    it('a row that another person removed goes only when the user changed nothing in it', () => {
        expect(merge([a, b], [a, { ...b, qty: 2 }], [b]).rows).toEqual([row('b', 2)])
        const merged = merge([a, b], [{ ...a, qty: 3 }, b], [b])
        expect(merged.rows).toEqual([row('a', 3), b])
        expect(ids(merged.origin)).toBe('ab')
    })

    it('a row that the user removed stays removed, and origin keeps it', () => {
        const merged = merge([a, b], [a], [a, { ...b, qty: 7 }])
        expect(merged.rows).toEqual([a])
        expect(merged.origin).toEqual([a, b])
        const again = merge([a, { ...b, qty: 7 }], merged.rows, [a, n, b], merged.origin)
        expect(ids(again.rows)).toBe('an')
    })
})

describe('the order', () => {
    it('is that of the side that moved rows', () => {
        expect(ids(merge([a, b, c], [a, b, { ...c, qty: 2 }], [c, a, b]).rows)).toBe('cab')
        expect(ids(merge([a, b, c], [b, a, c], [a, b, c, n]).rows)).toBe('bacn')
    })

    it('is that of the user when both moved rows', () => {
        expect(ids(merge([a, b, c], [b, a, c], [c, a, b]).rows)).toBe('bac')
    })
})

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

const CELLS = ['qty', 'note', 'size']

/** Changes the rows as a person does. */
function edited(rows: readonly TableRow[], side: string, random: (below: number) => number) {
    let out = rows.map(r => ({ ...r }))
    for (let step = random(6); step > 0; step--) {
        const at = random(out.length + 1)
        const what = random(5)
        if (what === 0 || out.length === 0) {
            const added = { id: `${side}${random(1e9)}`, qty: random(5), note: 'x', size: 0 }
            out = [...out.slice(0, at), added, ...out.slice(at)]
        } else if (what === 1) out = out.filter((_, i) => i !== at)
        else if (what === 2) {
            const [moved] = out.splice(random(out.length), 1)
            out.splice(at, 0, moved)
        } else {
            const target = out[random(out.length)]
            // Few values, so that both sides often take the same one
            target[CELLS[random(3)]] = random(4)
        }
    }
    return out
}

interface Round {
    before: RowMergeInput
    draft: TableRow[]
    live: TableRow[]
    rows: TableRow[]
}

const byId = (rows: readonly TableRow[]) => new Map(rows.map(r => [r.id, r] as const))

/** Each cell that the user changed has the value of the user, in the row of the user. */
function checkEditsOfUser({ before, draft, rows }: Round, label: string) {
    const [base, first, merged] = [byId(before.base), byId(before.origin), byId(rows)]
    for (const mine of draft) {
        const old = base.get(mine.id) ?? first.get(mine.id)
        const now = merged.get(mine.id)
        const changed = CELLS.filter(cell => old?.[cell] !== mine[cell])
        if (changed.length > 0) expect(now, `${label}: a lost row`).toBeDefined()
        for (const cell of changed) expect(now?.[cell], `${label}: a lost edit`).toBe(mine[cell])
    }
}

/** A cell differs from the live one only when the user changed it, and no removed row comes back. */
function checkWrites({ before, draft, live, rows }: Round, label: string) {
    const [base, first] = [byId(before.base), byId(before.origin)]
    const [theirs, own] = [byId(live), byId(draft)]
    for (const now of rows) {
        const other = theirs.get(now.id)
        const mine = own.get(now.id)
        if (!mine) expect(base.has(now.id), `${label}: a removed row`).toBe(false)
        const old = base.get(now.id) ?? first.get(now.id)
        for (const cell of CELLS) {
            if (!other || now[cell] === other[cell]) continue
            expect(mine?.[cell], `${label}: a write of nobody`).toBe(now[cell])
            expect(old?.[cell], `${label}: a write of nobody`).not.toBe(now[cell])
        }
    }
}

function checkRowsOfOther({ before, live, rows }: Round, label: string) {
    const [base, first, merged] = [byId(before.base), byId(before.origin), byId(rows)]
    for (const { id } of live) {
        const isKept = merged.has(id) || base.has(id) || first.has(id)
        expect(isKept, `${label}: a lost row of another person`).toBe(true)
    }
}

describe('random edits of two persons', () => {
    it('lose nothing of the user and write nothing else', () => {
        for (let seed = 1; seed <= 1000; seed++) {
            const random = randomOf(seed)
            const label = `seed ${seed}`
            const start = Array.from({ length: random(6) }, (_, i) =>
                row(`r${i}`, random(4), { size: random(4) })
            )
            let state: RowMergeInput = {
                base: start,
                origin: start,
                draft: start,
                live: start,
                computed: COMPUTED,
            }
            for (let round = 0; round < 4; round++) {
                const draft = edited(state.draft, 'u', random)
                const live = edited(state.base, 'o', random)
                const { rows, origin } = mergeRows({ ...state, draft, live })
                const done = { before: state, draft, live, rows }
                expect(byId(rows).size, `${label}: a row two times`).toBe(rows.length)
                checkEditsOfUser(done, label)
                checkWrites(done, label)
                checkRowsOfOther(done, label)
                const next = { ...state, base: live, origin, draft: rows, live }
                expect(mergeRows(next).rows, `${label}: a second merge`).toEqual(rows)
                const { base } = state
                const clean = mergeRows({ ...state, origin: base, draft: base, live })
                expect(clean.rows, `${label}: no edit`).toEqual(live)
                state = next
            }
        }
    })
})
