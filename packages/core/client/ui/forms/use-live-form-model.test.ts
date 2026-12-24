// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { ANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type LiveRow, RowPage, type RowValues } from './live-row.compiled'

// Two people edit the same two rows at the same time, each with the real hook and the real inputs, over one database.
// Each person has one form, which goes from one row to the other. Each seed is one random order of their acts and of the
// answers. For a long run, see SEEDS and FROM; ONE runs one seed. A failure gives its steps.

const { FORM_MODEL_SEEDS, FORM_MODEL_FROM, FORM_MODEL_ONE } = process.env
const SEEDS = Number(FORM_MODEL_SEEDS ?? 40)
const FROM = Number(FORM_MODEL_FROM ?? 1)
const STEPS = 40

type Field = keyof RowValues
const FIELDS: Field[] = ['a', 'b', 'c']
// Few values, so that both people often type the same one
const TEXTS = ['one', 'two', 'three', ' two ']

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

interface Kind {
    name: string
    /** The store shows a write at once, and takes nothing of the server until its answer. */
    isOptimistic: boolean
}

const ROWS = ['r1', 'r2'] as const
type RowName = (typeof ROWS)[number]
type Rows = Record<RowName, RowValues>

/** What one person has of one row. */
interface Mine {
    /** What the user can know of the server: the live row, with each own save that it still lacks. */
    known: RowValues
    live: RowValues
    /** The changes of the save on its way. */
    save?: Partial<RowValues>
    /** The value that the user saw when they began to change the field. Its keys are the changed fields. */
    began: Map<Field, string | undefined>
}

const mineOf = (row: RowValues): Mine => ({ known: row, live: row, began: new Map() })

function startPerson(name: string, first: Rows, { isOptimistic }: Kind) {
    const all: Record<RowName, Mine> = { r1: mineOf(first.r1), r2: mineOf(first.r2) }
    let at: RowName = 'r1'
    let isLoading = false
    let latest: LiveRow | undefined

    const element = () => {
        const { live, save } = all[at]
        const stored = isOptimistic ? { ...live, ...save } : live
        return createElement(RowPage, {
            name: at,
            values: isLoading ? undefined : stored,
            onRender: now => {
                latest = now
            },
        })
    }
    const page = render(element())
    const hook = () => {
        if (!latest) throw new Error('nothing was drawn')
        return latest
    }
    const input = (field: Field) =>
        within(page.container).getByLabelText<HTMLInputElement>(field, {
            selector: 'input, textarea',
        })
    const shown = (field: Field) => input(field).value
    /** The note that the input draws: none for the value that the user has too. */
    const noted = (field: Field) => {
        const theirs = fieldNotesOf(hook().form.control, field)?.theirs?.value
        return theirs === shown(field) ? undefined : theirs
    }
    const draw = () => act(() => page.rerender(element()))
    /** A field with the value of the row is no change of the user. */
    const forget = () => {
        const { save, known, began } = all[at]
        if (save || isLoading) return
        for (const field of FIELDS) if (shown(field) === known[field]) began.delete(field)
    }
    /** Without a save on its way, nothing of a row stays when the form leaves it. */
    const drop = (row: RowName) => {
        if (!all[row].save) all[row].began.clear()
    }
    return {
        name,
        unmount: page.unmount,
        shown,
        noted,
        at: () => at,
        isLoading: () => isLoading,
        isDirty: () => hook().isDirty,
        saveOf: (row: RowName) => all[row].save,
        isBehind: (rows: Rows) =>
            isLoading || (!all[at].save && FIELDS.some(f => rows[at][f] !== all[at].live[f])),
        changed: () => [...all[at].began.keys()],
        type: async (field: Field, text: string) => {
            const { began, known } = all[at]
            if (!began.has(field)) began.set(field, isLoading ? undefined : known[field])
            // After the first save, the form checks each input, and tells its state after that
            await act(async () => {
                fireEvent.change(input(field), { target: { value: text } })
                fireEvent.blur(input(field))
            })
            forget()
        },
        settle: forget,
        go: (row: RowName, values: RowValues, isLoaded: boolean) => {
            drop(at)
            at = row
            isLoading = !isLoaded
            if (!all[at].save) Object.assign(all[at], { live: values, known: values })
            draw()
            forget()
        },
        sync: (values: RowValues) => {
            isLoading = false
            // A row that comes during a save is the one before it
            if (!all[at].save) Object.assign(all[at], { live: values, known: values })
            draw()
            forget()
        },
        startSave: async () => {
            const { began, known } = all[at]
            const before = Object.fromEntries(FIELDS.map(f => [f, noted(f)]))
            const changes = await act(() => hook().changes())
            if (!changes) throw new Error(`${name}: no changes`)
            for (const field of Object.keys(changes) as Field[]) {
                const what = `${name} writes ${field}`
                expect(began.has(field), `${what}, which the user did not change`).toBe(true)
                // The user knows the value that the save replaces: they typed over it, or a note has it
                const seen = [began.get(field), before[field]]
                expect(seen, `${what} over a value with no note`).toContain(known[field])
            }
            if (Object.keys(changes).length === 0) return
            all[at].save = changes
            draw()
        },
        answer: (row: RowName, values: RowValues, isRefused: boolean) => {
            const mine = all[row]
            const { save: changes } = mine
            if (!changes) throw new Error(`${name}: no save of ${row}`)
            mine.save = undefined
            if (isRefused) {
                draw()
                act(() => hook().onError(new FerrobaseError('forbidden', 'No'), changes))
            } else {
                for (const [field, value] of Object.entries(changes) as [Field, string][])
                    mine.began.set(field, value)
                // The answer of the store of the app brings the row of the server. Else it comes later
                mine.known = { ...mine.known, ...changes }
                if (isOptimistic) Object.assign(mine, { live: values, known: values })
                let isClean = false
                act(() => {
                    isClean = hook().markSaved(changes).isClean
                    if (isOptimistic) page.rerender(element())
                })
                // A dialog closes then, and drops what the form still has
                if (isClean) expect(hook().isDirty, `${name} closes`).toBe(false)
            }
            if (row === at) forget()
            else drop(row)
        },
    }
}
type Person = ReturnType<typeof startPerson>

/** Without a save, a field that the user did not change has the value of the row, and no note. */
function check(person: Person, row: RowValues | undefined, when: string) {
    for (const field of FIELDS) {
        if (person.changed().includes(field)) continue
        const at = `${person.name} ${when}: ${field}`
        expect(person.shown(field), at).toBe(row?.[field] ?? '')
        expect(person.noted(field), at).toBeUndefined()
    }
    expect(person.isDirty(), `${person.name} ${when} is dirty`).toBe(person.changed().length > 0)
}

async function run(seed: number, kind: Kind) {
    const random = randomOf(seed)
    const rows: Rows = {
        r1: { a: 'one', b: 'one', c: 'one' },
        r2: { a: 'four', b: 'five', c: 'six' },
    }
    const people = ['A', 'B'].map(name => startPerson(name, rows, kind))
    const steps: string[] = []
    const answer = (person: Person, row: RowName, isRefused: boolean) => {
        if (!isRefused) rows[row] = { ...rows[row], ...person.saveOf(row) }
        person.answer(row, rows[row], isRefused)
    }
    const step = async () => {
        const person = people[random(people.length)]
        const what = random(8)
        if (what < 2) {
            const [field, text] = [FIELDS[random(FIELDS.length)], TEXTS[random(TEXTS.length)]]
            steps.push(`${person.name} types "${text}" in ${field}`)
            await person.type(field, text)
        } else if (what === 2 && !person.saveOf(person.at()) && !person.isLoading()) {
            steps.push(`${person.name} saves`)
            await person.startSave()
        } else if (what === 3) {
            const row = ROWS.find(name => person.saveOf(name))
            if (!row) return
            const isRefused = random(3) === 0
            steps.push(`${person.name} gets ${isRefused ? 'a refusal' : 'the answer'} for ${row}`)
            answer(person, row, isRefused)
        } else if (what < 6 && person.isBehind(rows)) {
            steps.push(`${person.name} gets the live row`)
            person.sync(rows[person.at()])
        } else if (what === 6) {
            const row = person.at() === 'r1' ? 'r2' : 'r1'
            const isLoaded = random(2) === 0
            steps.push(`${person.name} goes to ${row}${isLoaded ? '' : ', which loads'}`)
            person.go(row, rows[row], isLoaded)
            if (!person.saveOf(row)) check(person, isLoaded ? rows[row] : undefined, 'arrives')
        }
    }
    try {
        for (let i = 0; i < STEPS; i += 1) await step()
        steps.push('the end')
        for (const person of people)
            for (const row of ROWS) if (person.saveOf(row)) answer(person, row, false)
        for (const person of people) person.sync(rows[person.at()])
        // Until then, a row that another person set back looks like a row that lacks the save
        act(() => vi.advanceTimersByTime(ANSWERED_SAVE_MS + 10))
        for (const person of people) person.settle()
        for (const person of people) check(person, rows[person.at()], 'at the end')
    } catch (error) {
        throw new Error(`seed ${seed}, ${kind.name}:\n${steps.join('\n')}`, { cause: error })
    } finally {
        for (const { unmount } of people) unmount()
    }
}

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const KINDS: Kind[] = [
    { name: 'the store of the app', isOptimistic: true },
    { name: 'late live rows', isOptimistic: false },
]

it.each(KINDS)('two people and two rows: $name', async kind => {
    if (FORM_MODEL_ONE) return run(Number(FORM_MODEL_ONE), kind)
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await run(seed, kind)
})
