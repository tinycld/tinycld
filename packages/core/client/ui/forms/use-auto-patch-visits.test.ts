// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import {
    draftsInSaves,
    forgetSaves,
    isSaving,
    setUserOfSaves,
} from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    orderDefinition,
    orderFormHost,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import { type PatchResult, useEditFromChoices } from './use-form-edit'

// One person goes between records, or closes a screen and opens it again, while the saves of `useAutoPatch` run. The
// saves of a record go one at a time, and the last one has the newest values. For a long run of the model, see SEEDS.

const DELAY = 300
const definition = definitionSchema.parse({
    ...orderDefinition,
    fields: [
        ...orderDefinition.fields,
        { key: 'memo', kind: 'text', page: orderDefinition.pages[0].key, label: 'Memo' },
    ],
})
const orderForm = { id: 'o1', definition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }
type Split = Omit<PatchResult, 'written'>

interface Props {
    id: string
    name: string
    lines: TableRow[]
    at: Record<string, number>
    userId?: string
    fields?: Record<string, unknown>
}

const startScreen = (props: Props, save: (id: string, split: Split) => Promise<void>) =>
    renderHook(
        ({ id, name, lines, at, userId = 'me', fields = {} }: Props) => {
            const edit = useEditFromChoices(
                orders,
                orderFormHost,
                { id, name, form: 'o1', fields },
                { today: '2026-01-10', userId },
                {},
                { lines: { rows: lines, positions: at } }
            )
            useAutoPatch(edit, split => save(id, split), DELAY)
            return edit
        },
        { initialProps: props }
    )
type Screen = ReturnType<typeof startScreen>

const set = (screen: Screen, key: string, value: unknown) =>
    act(() => screen.result.current.form.setValue(key, value, { shouldDirty: true }))
const nameIn = (screen: Screen) => screen.result.current.form.getValues('name')
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    forgetSaves()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const lineOf = (id: string, qty: number): TableRow => ({ id, item: id, qty, rate: 1, amount: qty })

/** The two ways to leave a record and to come back to it. */
const WAYS = {
    'with a change of the record': (screen: Screen, props: Props) => {
        screen.rerender(props)
        return screen
    },
    'with a new screen': (screen: Screen, props: Props, open: (props: Props) => Screen) => {
        screen.unmount()
        return open(props)
    },
}

describe('the saves of one record', () => {
    interface Save {
        id: string
        columns: Record<string, unknown>
        end: () => void
        refuse: () => void
    }
    const w = (id: string, name = 'N'): Props => ({ id, name, lines: [], at: {} })

    function start() {
        const saves: Save[] = []
        const open = (props: Props) =>
            startScreen(
                props,
                (id, { columns }) =>
                    new Promise((resolve, reject) => {
                        const refuse = () => reject(new Error('refused'))
                        saves.push({ id, columns, end: resolve, refuse })
                    })
            )
        const sent = () => saves.map(({ id, columns }) => [id, columns.name])
        return { open, saves, sent, screen: open(w('w1')) }
    }

    for (const [way, go] of Object.entries(WAYS))
        describe(way, () => {
            /** Types "one", which is on its way, and "one two", leaves the record and comes back. */
            async function comeBack() {
                const started = start()
                const { open, screen: first } = started
                set(first, 'name', 'one')
                await wait(DELAY)
                set(first, 'name', 'one two')
                const other = go(first, w('w2', 'Other'), open)
                expect(nameIn(other)).toBe('Other')
                const screen = go(other, w('w1'), open)
                return { ...started, screen }
            }

            it('an old visit does not write over the newer text of the next one', async () => {
                const { screen, saves, sent } = await comeBack()
                expect(nameIn(screen)).toBe('one two')
                set(screen, 'name', 'one two three')
                await wait(DELAY)
                expect(sent()).toEqual([['w1', 'one']])
                await act(async () => saves[0].end())
                await wait(DELAY)
                expect(sent()).toEqual([
                    ['w1', 'one'],
                    ['w1', 'one two three'],
                ])
                await act(async () => saves[1].end())
                await wait(DELAY)
                expect(saves).toHaveLength(2)
                expect(nameIn(screen)).toBe('one two three')
            })

            it('the next visit has the changes that still wait, and they are saved', async () => {
                const { screen, saves, sent } = await comeBack()
                expect(nameIn(screen)).toBe('one two')
                await act(async () => saves[0].end())
                await wait(DELAY)
                expect(sent()).toEqual([
                    ['w1', 'one'],
                    ['w1', 'one two'],
                ])
            })

            it('a refused save of the old visit is an edit of the next one', async () => {
                vi.spyOn(console, 'error').mockImplementation(() => {})
                const { open, saves, sent, screen: first } = start()
                set(first, 'name', 'one')
                await wait(DELAY)
                const screen = go(go(first, w('w2', 'Other'), open), w('w1'), open)
                expect(nameIn(screen)).toBe('one')
                await act(async () => saves[0].refuse())
                expect(nameIn(screen)).toBe('one')
                expect(screen.result.current.form.getFieldState('name').isDirty).toBe(true)
                go(screen, w('w2', 'Other'), open)
                await wait(0)
                expect(sent()).toEqual([
                    ['w1', 'one'],
                    ['w1', 'one'],
                ])
            })

            it('nothing stays after the last answer', async () => {
                const { open, saves, screen } = await comeBack()
                const { recordKey } = screen.result.current
                const other = go(screen, w('w2', 'Other'), open)
                await act(async () => saves[0].end())
                await wait(DELAY)
                expect(isSaving(recordKey)).toBe(true)
                await act(async () => saves[1].end())
                await wait(DELAY)
                expect(isSaving(recordKey)).toBe(false)
                expect(draftsInSaves(recordKey)).toEqual([])
                expect(nameIn(go(other, w('w1', 'From the server'), open))).toBe('From the server')
            })

            it('the next user does not get the changes of the one before', async () => {
                const { open, screen: first } = start()
                set(first, 'name', 'one')
                await wait(DELAY)
                const other = go(first, w('w2', 'Other'), open)
                const screen = go(other, { ...w('w1'), userId: 'next' }, open)
                expect(nameIn(screen)).toBe('N')
            })
        })

    it('a change that waits is not saved after another user signed in', async () => {
        // With no server in the test, its address is empty
        setUserOfSaves('', 'me')
        const { saves, screen } = start()
        set(screen, 'name', 'one')
        await wait(DELAY)
        set(screen, 'name', 'one two')
        const { recordKey } = screen.result.current
        screen.unmount()
        setUserOfSaves('', 'next')
        expect(draftsInSaves(recordKey)).toEqual([])
        await act(async () => saves[0].end())
        await wait(DELAY)
        expect(saves).toHaveLength(1)
    })

    it('a screen that closes after a sign-out saves nothing more', async () => {
        setUserOfSaves('', 'me')
        const { saves, screen } = start()
        set(screen, 'name', 'one')
        await wait(DELAY)
        set(screen, 'name', 'one two')
        act(() => setUserOfSaves('', null))
        screen.unmount()
        act(() => setUserOfSaves('', 'next'))
        await act(async () => saves[0].end())
        await wait(DELAY)
        expect(saves).toHaveLength(1)
        expect(draftsInSaves(screen.result.current.recordKey)).toEqual([])
    })

    it('a sign-out while the patch is made sends nothing', async () => {
        setUserOfSaves('', 'me')
        const { saves, screen } = start()
        set(screen, 'name', 'one')
        screen.unmount()
        setUserOfSaves('', 'next')
        await wait(DELAY)
        expect(saves).toEqual([])
    })

    it('a screen that stays saves the text of the same user after a new sign-in', async () => {
        setUserOfSaves('', 'me')
        const { sent, screen } = start()
        act(() => setUserOfSaves('', null))
        act(() => setUserOfSaves('', 'me'))
        set(screen, 'name', 'one')
        await wait(DELAY)
        expect(sent()).toEqual([['w1', 'one']])
    })

    it('a save that is refused after the screen closed is sent one time', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { saves, screen } = start()
        set(screen, 'name', 'one')
        await wait(DELAY)
        screen.unmount()
        await act(async () => saves[0].refuse())
        await wait(DELAY)
        expect(saves).toHaveLength(1)
        expect(isSaving(screen.result.current.recordKey)).toBe(false)
    })

    it('a newer change is still sent when the save before it is refused after the screen closed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { saves, sent, screen } = start()
        set(screen, 'name', 'one')
        await wait(DELAY)
        set(screen, 'name', 'one two')
        screen.unmount()
        await act(async () => saves[0].refuse())
        await wait(DELAY)
        expect(sent()).toEqual([
            ['w1', 'one'],
            ['w1', 'one two'],
        ])
    })

    it('a change that waits is saved over the JSON column of now, and not of the old visit', async () => {
        const columns: Record<string, unknown>[] = []
        let end = () => {}
        const save = (_id: string, { fields }: Split) => {
            columns.push(fields)
            return new Promise<void>(resolve => {
                end = resolve
            })
        }
        const old = { ...w('w1'), fields: { memo: 'a', other: 1 } }
        const screen = startScreen(old, save)
        set(screen, 'memo', 'b')
        await wait(DELAY)
        set(screen, 'memo', 'c')
        screen.rerender(w('w2'))
        screen.rerender({ ...old, fields: { memo: 'a', other: 2 } })
        await act(async () => end())
        await wait(DELAY)
        expect(columns).toEqual([
            { memo: 'b', other: 1 },
            { memo: 'c', other: 2 },
        ])
    })
})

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

/** The database after a save. Undefined for a write that it refuses. */
function written(stored: Stored, { columns, tableWrites }: Split): Stored | undefined {
    const rows = new Map(stored.rows.map(entry => [entry[1].id, entry] as const))
    const { insert = [], update = [], remove = [] } = tableWrites.lines ?? {}
    for (const { row, position } of insert) {
        if (rows.has(row.id)) return undefined
        rows.set(row.id, [position, row])
    }
    for (const { id, cells, position } of update) {
        const old = rows.get(id)
        if (!old) return undefined
        rows.set(id, [position ?? old[0], { ...old[1], ...cells }])
    }
    for (const id of remove) rows.delete(id)
    return { name: String(columns.name ?? stored.name), rows: [...rows.values()] }
}

const { FORM_VISITS_SEEDS, FORM_VISITS_FROM } = process.env
const SEEDS = Number(FORM_VISITS_SEEDS ?? 40)
const FROM = Number(FORM_VISITS_FROM ?? 1)
const IDS = ['w1', 'w2']

/** One person with two records, a database that answers each save later, and another person who edits both records. */
class Visits {
    readonly random: Random
    server = new Map(
        IDS.map((id): [string, Stored] => {
            const rows = ['a', 'b'].map((row, i) => [i, lineOf(`${id}-${row}`, 1)] as const)
            return [id, { name: `n-${id}`, rows }]
        })
    )
    open: { id: string; split: Split }[] = []
    /** The last value that the user typed, by record and field or row. */
    typed = new Map(IDS.map(id => [id, new Map<string, unknown>()] as const))
    /** The records whose last save was refused: the edits stay in the form until the next act of the user. */
    refused = new Set<string>()
    bad: string[] = []
    steps: string[] = []
    id = 'w1'
    count = 0
    screen: Screen
    isOpen = true

    constructor(
        seed: number,
        readonly canRefuse: boolean
    ) {
        this.random = randomOf(seed)
        this.screen = startScreen(this.props(), this.save)
    }

    stored(id: string): Stored {
        const stored = this.server.get(id)
        if (!stored) throw new Error(`no record ${id}`)
        return stored
    }

    /** The store shows each write at once. */
    props(): Props {
        const mine = this.open.filter(({ id }) => id === this.id)
        const shown = mine.reduce((s, { split }) => written(s, split) ?? s, this.stored(this.id))
        const rows = [...shown.rows].sort(([p, x], [q, y]) => p - q || (x.id < y.id ? -1 : 1))
        return {
            id: this.id,
            name: shown.name,
            lines: rows.map(([, row]) => row),
            at: Object.fromEntries(rows.map(([position, row]) => [row.id, position])),
        }
    }

    show() {
        if (this.isOpen) this.screen.rerender(this.props())
    }

    save = async (id: string, split: Split) => {
        const { lines } = split.tableWrites
        const ids = [
            ...(lines?.insert ?? []).map(({ row }) => row.id),
            ...(lines?.update ?? []).map(update => update.id),
            ...(lines?.remove ?? []),
        ]
        for (const row of ids) if (!row.startsWith(id)) this.bad.push(`${row} is written in ${id}`)
        if (this.open.some(other => other.id === id))
            this.bad.push(`two saves of ${id} at one time`)
        this.steps.push(`save ${id} ${split.columns.name} ${ids}`)
        const save = { id, split }
        this.open.push(save)
        const next =
            this.canRefuse && this.random(5) === 0 ? undefined : written(this.stored(id), split)
        if (next) {
            this.server.set(id, next)
            this.refused.delete(id)
        } else this.refused.add(id)
        await new Promise(resolve => setTimeout(resolve, this.random(900)))
        this.open = this.open.filter(other => other !== save)
        this.show()
        this.steps.push(`${next ? 'saved' : 'refused'} ${id} ${split.columns.name} ${ids}`)
        // With no form for them, the edits of a refused save are gone
        if (!next && (this.id !== id || !this.isOpen)) this.typed.get(id)?.clear()
        if (!next) throw new Error('refused')
    }

    type(key: string, name: string, value: unknown) {
        set(this.screen, key, value)
        this.typed.get(this.id)?.set(name, Array.isArray(value) ? this.count : value)
        this.steps.push(`type ${this.id} ${name} ${this.count}`)
    }

    async step() {
        const { random } = this
        const rows = this.screen.result.current.form.getValues('lines') as TableRow[]
        const count = ++this.count
        const what = random(8)
        if (what === 0) this.type('name', 'name', `t${count}`)
        else if (what === 1) {
            const at = random(rows.length)
            this.type(`lines.${at}.qty`, rows[at].id, count)
        } else if (what === 2) {
            const row = lineOf(`${this.id}-${count}`, count)
            this.type('lines', row.id, [...rows.map(r => ({ ...r })), row])
        } else if (what === 3) this.go(random(2) === 0)
        else if (what === 4) this.other(IDS[random(2)], count)
        else await wait(random(700))
    }

    go(isNewScreen: boolean) {
        this.id = this.id === 'w1' ? 'w2' : 'w1'
        this.steps.push(`go ${this.id}${isNewScreen ? ' with a new screen' : ''}`)
        if (!isNewScreen) {
            this.show()
            return
        }
        this.screen.unmount()
        this.screen = startScreen(this.props(), this.save)
    }

    /** Another person writes a cell that the user never writes. */
    other(id: string, count: number) {
        const { name, rows } = this.stored(id)
        const [[position, row], ...rest] = rows
        this.server.set(id, { name, rows: [[position, { ...row, item: `o${count}` }], ...rest] })
        if (this.open.length === 0) this.show()
    }

    check() {
        for (const [id, typed] of this.typed) {
            // No change comes after the refusal, so nothing sends the edits again
            if (this.refused.has(id)) continue
            const { name, rows } = this.stored(id)
            for (const [key, value] of typed) {
                const has = key === 'name' ? name : rows.find(([, row]) => row.id === key)?.[1].qty
                if (has !== value) this.bad.push(`${id} ${key} has ${has}, typed ${value}`)
            }
        }
    }

    async run(isLeft: boolean) {
        for (let i = 0; i < 30; i++) await this.step()
        if (isLeft) {
            this.isOpen = false
            this.screen.unmount()
        }
        await wait(8000)
        this.check()
        if (!isLeft) this.screen.unmount()
        await wait(3000)
        return this.bad
    }
}

for (const canRefuse of [false, true])
    it(`the visits to two records lose no edit${canRefuse ? ', with refusals' : ''}`, async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const bad: string[] = []
        for (let seed = FROM; seed < FROM + SEEDS; seed++) {
            const visits = new Visits(seed, canRefuse)
            const found = await visits.run(seed % 2 === 0)
            if (found.length > 0)
                bad.push([`seed ${seed}: ${found.join('; ')}`, ...visits.steps].join('\n'))
        }
        expect(bad).toEqual([])
    })
