// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { ANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type OrderEdit, OrderEditPage, type OrderEditProps } from './order-edit.compiled'
import type { PatchResult } from './use-form-edit'

// Two or three people edit one record at the same time, each with the real hook and the real inputs, over one database.
// With nothing to save, the form of a person also goes to another record and back. Each seed is one random order of
// their acts and of the answers. For a long run, see SEEDS and FROM; ONE seed prints its steps.

/** The rows of a lost write. `look` brings what the server has into the store of the person. */
interface FakeRow {
    look: () => void
}
vi.mock('@tinycld/core/client/internal/lib/lost-writes', () => ({
    watchLostWrites: () => {},
    lostRowsOf: (error: { rows?: FakeRow[] }) => error.rows ?? [],
    readLostRows: async (rows: FakeRow[], work: (outcomes: Map<FakeRow, string>) => unknown) => {
        for (const row of rows) row.look()
        return work(new Map())
    },
}))

const { FORM_MODEL_SEEDS, FORM_MODEL_FROM, FORM_MODEL_ONE } = process.env
// One seed with the real inputs takes about 0.2 s
const SEEDS = Number(FORM_MODEL_SEEDS ?? 8)
const FROM = Number(FORM_MODEL_FROM ?? 1)
const STEPS = 35

interface Kind {
    name: string
    /** The store shows a write at once, and takes nothing of the server until its answers are in. */
    isOptimistic: boolean
    /** An answer brings the row of the server. Else the live rows come later. */
    hasEcho: boolean
    /** The answers come in a random order. */
    isMixed?: boolean
    /** The users also move rows. */
    canMove?: boolean
    /** How many saves of one person can be open. */
    saves: number
}

const KINDS: Kind[] = [
    { name: 'the store of the app', isOptimistic: true, hasEcho: true, saves: 1 },
    { name: 'with moves', isOptimistic: true, hasEcho: true, canMove: true, saves: 1 },
    { name: 'with three saves', isOptimistic: true, hasEcho: true, canMove: true, saves: 3 },
    { name: 'late live rows', isOptimistic: false, hasEcho: false, saves: 1 },
    { name: 'late live rows and three saves', isOptimistic: false, hasEcho: false, saves: 3 },
    { name: 'answers in any order', isOptimistic: true, hasEcho: true, isMixed: true, saves: 3 },
]

type Random = (below: number) => number

/** Numbers from a seed (mulberry32), so a failure comes back. */
function randomOf(seed: number): Random {
    let state = seed
    return below => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) % below
    }
}

interface Stored {
    name: string
    rows: readonly (readonly [position: number, row: TableRow])[]
}

const lineOf = (id: string, item: string, qty: number, rate: number): TableRow => ({
    id,
    item,
    qty,
    rate,
    amount: qty * rate,
})

const FIRST: Stored = {
    name: 'N',
    rows: [
        [0, lineOf('a', 'gear', 2, 3)],
        [1, lineOf('b', 'cog', 1, 6)],
        [2, lineOf('c', 'nut', 5, 1)],
    ],
}

const propsOf = ({ name, rows }: Stored) => ({
    id: 'w1',
    name,
    lines: [...rows]
        .sort(([p, x], [q, y]) => p - q || (x.id < y.id ? -1 : 1))
        .map(([, row]) => row),
    positions: Object.fromEntries(rows.map(([position, row]) => [row.id, position])),
})

/** The database after a save. With `isStrict`, undefined for a write that it refuses. */
function written(stored: Stored, result: PatchResult, isStrict: boolean): Stored | undefined {
    const rows = new Map(stored.rows.map(entry => [entry[1].id, entry] as const))
    const plan = result.tableWrites.lines
    for (const { row, position } of plan?.insert ?? []) {
        if (rows.has(row.id) && isStrict) return undefined
        rows.set(row.id, [position, row])
    }
    for (const { id, cells, position } of plan?.update ?? []) {
        const old = rows.get(id)
        if (!old && isStrict) return undefined
        if (old) rows.set(id, [position ?? old[0], { ...old[1], ...cells }])
    }
    for (const id of plan?.remove ?? []) if (!rows.delete(id) && isStrict) return undefined
    return { name: String(result.columns.name ?? stored.name), rows: [...rows.values()] }
}

function mount(stored: Stored) {
    let edit: OrderEdit | undefined
    const element = (props: OrderEditProps) =>
        createElement(OrderEditPage, {
            ...props,
            onRender: now => {
                edit = now
            },
        })
    const page = render(element(propsOf(stored)))
    const typeIn = (input: HTMLElement, value: unknown) =>
        act(async () => {
            fireEvent.change(input, { target: { value: String(value) } })
        })
    return {
        edit: () => {
            if (!edit) throw new Error('nothing was drawn')
            return edit
        },
        rerender: (props: OrderEditProps) => act(() => page.rerender(element(props))),
        unmount: page.unmount,
        typeName: (value: string) => typeIn(within(page.container).getByLabelText('Name'), value),
        typeCell: (row: string, cell: string, value: unknown) =>
            typeIn(within(page.container).getByTestId(`form-table-lines-${row}-${cell}`), value),
    }
}

/** A record that nobody edits. */
const OTHER = { id: 'w2', name: 'Other', lines: [], positions: {} }
const LOADING = { id: 'w2', name: undefined, lines: undefined, positions: {} }

const cellKey = (id: string, cell: string) => `${id}.${cell}`
const short = (rows: readonly TableRow[]) => rows.map(r => `${r.id}:${r.item}/${r.qty}`).join(' ')

interface OpenSave {
    result: PatchResult
    isRefused: boolean
    state: 'sent' | 'saved' | 'failed'
    /** The number of the last edit of anybody before the save. */
    count: number
}

class Person {
    snapshot: Stored
    looks = 0
    open: OpenSave[] = []
    /** The last value that this person typed in each cell, and in the name. */
    typed = new Map<string, unknown>()
    removed = new Set<string>()
    added = new Set<string>()
    /** The cells with an edit that no answered save has, with the number of the last edit. */
    unsaved = new Map<string, number>()
    readonly hook: ReturnType<typeof mount>

    constructor(
        readonly world: World,
        readonly id: string
    ) {
        this.snapshot = world.server
        this.hook = mount(this.snapshot)
    }

    /** The look after a lost save. */
    look = () => {
        this.looks += 1
        this.snapshot = this.world.server
        this.show()
    }

    notes() {
        const { control } = this.hook.edit().form
        return JSON.stringify(['name', 'lines'].map(key => fieldNotesOf(control, key)))
    }

    /** A look that brings a note of another person stops the first press. The user then saves again. */
    async patch() {
        const before = this.notes()
        const looks = this.looks
        const result = await this.press()
        if (result || this.looks === looks) return result
        if (this.notes() === before) this.world.fail(`${this.id} saves nothing, and sees no note`)
        return this.press()
    }

    /** The hook can read the rows of a lost save first. They are drawn at the end of the first `act`, as in the app. */
    async press() {
        let result: ReturnType<OrderEdit['patch']> | undefined
        await act(async () => {
            result = this.hook.edit().patch()
            for (let turn = 0; turn < 10; turn++) await Promise.resolve()
        })
        await act(() => vi.advanceTimersByTimeAsync(1))
        return result
    }

    get rows() {
        return this.hook.edit().form.getValues('lines') as TableRow[]
    }

    set(key: string, value: unknown) {
        act(() => this.hook.edit().form.setValue(key, value, { shouldDirty: true }))
    }

    /** The form goes to another record and comes back. The question before a loss is not part of the hook. */
    async visitOther(isLoaded: boolean) {
        const { snapshot, open, world } = this
        const { name, lines } = propsOf(snapshot)
        const { form } = this.hook.edit()
        const cells = (rows: readonly TableRow[]) => JSON.stringify(rows.map(r => [r.item, r.qty]))
        const isClean = form.getValues('name') === name && cells(this.rows) === cells(lines)
        // With late live rows, a form that is equal to them can still have a change over an answered save
        const isCurrent = snapshot === world.server
        if (!isClean || !isCurrent || open.length > 0) return
        if (!isLoaded) this.hook.rerender(LOADING)
        this.hook.rerender(OTHER)
        const shown = JSON.stringify([form.getValues('name'), this.rows])
        if (shown !== '["Other",[]]') world.fail(`${this.id} sees ${shown} in the other record`)
        const result = await this.patch()
        const writes = JSON.stringify(result?.written)
        if (writes !== '{}') world.fail(`${this.id} writes ${writes} in the other record`)
        this.show()
    }

    show() {
        const { isOptimistic } = this.world.kind
        const over = isOptimistic ? this.open : []
        const shown = over.reduce((s, { result }) => written(s, result, false) ?? s, this.snapshot)
        this.hook.rerender(propsOf(shown))
        const ids = this.rows.map(row => row.id)
        if (new Set(ids).size !== ids.length) this.world.fail(`${this.id} has a row two times`)
    }

    insert(at: number) {
        const count = ++this.world.count
        const row = lineOf(`${this.id}${count}`, `i${count}`, count, 0)
        this.set('lines', [...this.rows.slice(0, at), row, ...this.rows.slice(at)].map(copy))
        this.added.add(row.id)
        this.typed.set(cellKey(row.id, 'qty'), row.qty)
        this.typed.set(cellKey(row.id, 'item'), row.item)
        for (const cell of ['qty', 'item']) this.unsaved.set(cellKey(row.id, cell), count)
    }

    remove(id: string) {
        this.set('lines', this.rows.filter(row => row.id !== id).map(copy))
        this.removed.add(id)
        this.added.delete(id)
        for (const cell of ['qty', 'item']) this.typed.delete(cellKey(id, cell))
    }

    move(from: number, to: number) {
        const rows = this.rows.map(copy)
        rows.splice(to, 0, ...rows.splice(from, 1))
        this.set('lines', rows)
    }

    async type(random: Random) {
        const { rows, world } = this
        const at = random(rows.length + 1)
        const what = random(8)
        if (what === 0) {
            const name = `${this.id}${++world.count}`
            await this.hook.typeName(name)
            this.typed.set('name', name)
        } else if (what === 1 || !rows[at]) this.insert(at)
        else if (what === 2) this.remove(rows[at].id)
        else if (what === 3 && world.kind.canMove) this.move(at, random(rows.length))
        else {
            const cell = random(2) ? 'qty' : 'item'
            const count = ++world.count
            const value = cell === 'qty' ? count : `t${count}`
            await this.hook.typeCell(rows[at].id, cell, value)
            this.typed.set(cellKey(rows[at].id, cell), value)
            this.unsaved.set(cellKey(rows[at].id, cell), count)
        }
    }

    /** True when there was something to save. */
    async save(isRefused: boolean) {
        const result = await this.patch()
        if (!result) {
            this.world.fail(`${this.id} has a patch that the check refuses`)
            return false
        }
        if (Object.keys(result.written).length === 0) return false
        this.checkWrites(result)
        this.open.push({ result, isRefused, state: 'sent', count: this.world.count })
        if (this.world.kind.isOptimistic) this.show()
        return true
    }

    /** A save writes only what this person did. */
    checkWrites({ columns, tableWrites: { lines } }: PatchResult) {
        const fail = (text: string) => this.world.fail(`${this.id} ${text}`)
        if (columns.name !== undefined && !this.typed.has('name')) fail('writes the name')
        for (const { id, cells } of lines?.update ?? [])
            for (const cell of Object.keys(cells))
                if (cell !== 'amount' && !this.typed.has(cellKey(id, cell)))
                    fail(`writes ${cell} of ${id}, which it did not change`)
        for (const id of lines?.remove ?? [])
            if (!this.removed.has(id)) fail(`removes ${id}, which it did not remove`)
        for (const { row } of lines?.insert ?? [])
            if (!['qty', 'item'].some(cell => this.unsaved.has(cellKey(row.id, cell))))
                fail(`adds ${row.id} again, with no edit in it`)
    }

    noteSaved({ result, count }: OpenSave) {
        const { insert = [], update = [] } = result.tableWrites.lines ?? {}
        const cells = [
            ...insert.flatMap(({ row }) => ['qty', 'item'].map(cell => cellKey(row.id, cell))),
            ...update.flatMap(u => Object.keys(u.cells).map(cell => cellKey(u.id, cell))),
        ]
        const isSaved = (key: string) => (this.unsaved.get(key) ?? 0) <= count
        for (const key of cells.filter(isSaved)) this.unsaved.delete(key)
    }

    /** The database takes or refuses the next save. The person does not know it yet. */
    commit() {
        const save = this.open.find(({ state }) => state === 'sent')
        if (!save) return
        const { server } = this.world
        const next = save.isRefused ? undefined : written(server, save.result, true)
        save.state = next ? 'saved' : 'failed'
        this.world.server = next ?? server
    }

    /** With `isLost`, the form learns only that no answer came. */
    answer(random: Random, isLost = false) {
        const done = this.open.filter(({ state }) => state !== 'sent')
        const save = done[this.world.kind.isMixed ? random(done.length || 1) : 0]
        if (!save) return
        const tell = () => {
            const { markSaved, markFailed } = this.hook.edit()
            if (isLost) {
                const error = new FerrobaseError('unknown_outcome', 'No')
                const rows = [{ look: this.look }]
                act(() => markFailed(save.result.written, Object.assign(error, { rows })))
                return
            }
            const mark = save.state === 'saved' ? markSaved : markFailed
            if (save.state === 'saved') this.noteSaved(save)
            act(() => mark(save.result.written))
        }
        const takeRows = () => {
            this.open = this.open.filter(other => other !== save)
            if (this.world.kind.hasEcho) this.snapshot = this.world.server
            this.show()
        }
        for (const step of random(2) ? [tell, takeRows] : [takeRows, tell]) step()
        // The timer of the form, before the user can do anything
        if (isLost) act(() => vi.advanceTimersByTime(2))
    }

    deliver() {
        if (this.world.kind.isOptimistic && this.open.length > 0) return
        this.snapshot = this.world.server
        this.show()
    }

    finishSaves(random: Random) {
        while (this.open.length > 0) {
            this.commit()
            this.answer(random)
        }
    }
}

const copy = (row: TableRow) => ({ ...row })

class World {
    server = FIRST
    count = 0
    bad: string[] = []
    steps: string[] = []
    readonly people: Person[]

    constructor(
        readonly kind: Kind,
        readonly random: Random
    ) {
        this.people = ['u', 'v', 'w'].slice(0, 2 + random(2)).map(id => new Person(this, id))
    }

    fail(text: string) {
        this.bad.push(text)
        this.steps.push(`BAD ${text}`)
    }

    log(person: Person, what: string) {
        if (FORM_MODEL_ONE === undefined) return
        const server = short(propsOf(this.server).lines)
        const live = short(person.rows)
        this.steps.push(`${person.id} ${what.padEnd(8)} form ${live} | server ${server}`)
    }

    async step() {
        const { random, people, kind } = this
        const person = people[random(people.length)]
        const what = random(9)
        if (what < 3) await person.type(random)
        else if (what === 3) {
            if (person.open.length < kind.saves) await person.save(random(4) === 0)
        } else if (what === 4) person.commit()
        else if (what === 5) person.answer(random, random(4) === 0)
        else if (what === 6) await person.visitOther(random(2) === 0)
        else person.deliver()
        const names = ['type', 'type', 'type', 'save', 'commit', 'answer', 'visit']
        this.log(person, names[what] ?? 'deliver')
    }

    /**
     * The time of the limit goes by. The live rows of each person come before it: a form that waits longer takes its
     * live rows for the truth, so a new row that the user removed in the meantime shows again when it comes.
     */
    passLimit() {
        for (const person of this.people) person.deliver()
        act(() => {
            vi.advanceTimersByTime(ANSWERED_SAVE_MS + 1000)
        })
    }

    /** Each person saves until nobody has something to save. */
    async settle() {
        let quiet = 0
        for (let round = 0; round < 14 && quiet < 2; round++) {
            let isSaved = false
            for (const person of this.people) {
                person.finishSaves(this.random)
                this.passLimit()
                if (await person.save(false)) isSaved = true
                person.finishSaves(this.random)
                this.log(person, 'settle')
            }
            this.passLimit()
            quiet = isSaved ? 0 : quiet + 1
        }
        if (quiet < 2) this.fail('the saves do not end')
    }

    checkRows() {
        const stored = new Set(this.server.rows.map(([, row]) => row.id))
        const isRemoved = (id: string) => this.people.some(({ removed }) => removed.has(id))
        const isEdited = (id: string) =>
            this.people.some(({ typed }) => typed.has(`${id}.qty`) || typed.has(`${id}.item`))
        for (const { added, removed } of this.people) {
            for (const id of added)
                if (!stored.has(id) && !isRemoved(id)) this.fail(`the new row ${id} is lost`)
            // It can come back only with an edit of another person, whose save adds it again
            for (const id of removed)
                if (stored.has(id) && !isEdited(id)) this.fail(`the removed row ${id} is back`)
        }
    }

    checkEdits() {
        const rows = new Map(this.server.rows.map(([, row]) => [row.id, row] as const))
        const isRemoved = (id: string) => this.people.some(({ removed }) => removed.has(id))
        for (const key of new Set(this.people.flatMap(({ typed }) => [...typed.keys()]))) {
            const typed = this.people.filter(p => p.typed.has(key)).map(p => p.typed.get(key))
            const [id, cell] = key.split('.')
            if (key !== 'name' && isRemoved(id)) continue
            const value = key === 'name' ? this.server.name : rows.get(id)?.[cell]
            if (!typed.includes(value)) this.fail(`the edit of ${key} is lost: ${value}`)
        }
    }

    /** Each form shows the database and has no message. */
    checkForms() {
        const { name, lines } = propsOf(this.server)
        const cells = (rows: readonly TableRow[]) => rows.map(r => [r.id, r.item, r.qty, r.rate])
        const server = JSON.stringify([name, cells(lines)])
        for (const { id, hook, rows } of this.people) {
            const { form } = hook.edit()
            const own = JSON.stringify([form.getValues('name'), cells(rows)])
            if (own !== server) this.fail(`${id} shows ${own}, and the server has ${server}`)
            if (fieldNotesOf(form.control, 'lines')) this.fail(`${id} has a message left`)
        }
    }

    /** One more save of the table gives each row its own place, with the new line as the last one. */
    async checkPositions() {
        const [person] = this.people
        person.insert(person.rows.length)
        const ids = person.rows.map(row => row.id)
        await person.save(false)
        person.finishSaves(this.random)
        const stored = [...this.server.rows].sort(([p], [q]) => p - q)
        const isRight = stored.every(([position, row], i) => position === i && row.id === ids[i])
        if (!isRight || stored.length !== ids.length)
            this.fail(`the positions are ${stored.map(([p, { id }]) => `${id}@${p}`)}, not ${ids}`)
    }

    async run() {
        for (let i = 0; i < STEPS; i++) await this.step()
        await this.settle()
        this.checkRows()
        this.checkEdits()
        this.checkForms()
        await this.checkPositions()
        for (const { hook } of this.people) hook.unmount()
        return this.bad
    }
}

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const seeds = FORM_MODEL_ONE
    ? FORM_MODEL_ONE.split(',').map(Number)
    : Array.from({ length: SEEDS }, (_, i) => FROM + i)

for (const kind of KINDS)
    it(`people who edit one record lose nothing and write only their own changes: ${kind.name}`, async () => {
        const bad: string[] = []
        for (const seed of seeds) {
            const world = new World(kind, randomOf(seed))
            const found = await world.run()
            if (found.length === 0) continue
            bad.push([`seed ${seed}: ${found.join('; ')}`, ...world.steps].join('\n'))
        }
        expect(bad).toEqual([])
    })
