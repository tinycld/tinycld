// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import {
    ANSWERED_SAVE_MS,
    UNANSWERED_SAVE_MS,
} from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type LiveRow, type Order, RowPage, type RowValues } from './live-row.compiled'

// Two people edit the same two rows at the same time, each with the real hook and the real inputs, over one database.
// Each person has one form, which goes from one row to the other. Each seed is one random order of their acts and of the
// answers. For a long run, see SEEDS and FROM; ONE runs one seed. A failure gives its steps.

/** A row of a lost write. `look` brings what the server has into the store of the person. */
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
const SEEDS = Number(FORM_MODEL_SEEDS ?? 40)
const FROM = Number(FORM_MODEL_FROM ?? 1)
const STEPS = 40

type Field = keyof RowValues
const FIELDS: Field[] = ['a', 'b', 'c', 'd', 'files']
// Few values, so that both people often type the same one
const TEXTS = ['one', 'two', 'three', ' two ']
const ORDERS: Order[] = [
    ['a', 'c', 'd'],
    ['d', 'a', 'c'],
    ['c', 'd', 'a'],
]

/** What the input shows for a value: it is empty for one that the row lacks. */
const textOf = (value: RowValues[Field]) => (Array.isArray(value) ? value.join(' ') : (value ?? ''))

/** A list of the server and one of the form are two objects. Null is not the same as a missing value. */
const isSame = (one: RowValues[Field], two: RowValues[Field]) =>
    JSON.stringify(one) === JSON.stringify(two)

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
    /** The user left the row during the save, and the form dropped all: it knows only what the row shows. */
    hasLeft?: boolean
    /** The value that the user saw when they began to change the field. Its keys are the changed fields. */
    began: Map<Field, string>
    /** The values of the saves that ended with "no answer came". The row does not tell yet if the server has them. */
    lost: Map<Field, RowValues[Field][]>
}

const mineOf = (row: RowValues): Mine => ({
    known: row,
    live: row,
    began: new Map(),
    lost: new Map(),
})

/** `server` has the rows of now. */
function startPerson(name: string, server: Rows, { isOptimistic }: Kind) {
    const all: Record<RowName, Mine> = { r1: mineOf(server.r1), r2: mineOf(server.r2) }
    let looks = 0
    let at: RowName = 'r1'
    let isLoading = false
    let order = ORDERS[0]
    let latest: LiveRow | undefined

    const stored = () => ({ ...all[at].live, ...(isOptimistic && all[at].save) })
    const element = () => {
        return createElement(RowPage, {
            name: at,
            values: isLoading ? undefined : stored(),
            order,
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
    const shown = (field: Field) =>
        field === 'files' ? textOf(hook().form.getValues(field)) : input(field).value
    /** The note that the input draws: none for the value that the user has too. */
    const noted = (field: Field) => {
        const note = fieldNotesOf(hook().form.control, field)?.theirs
        const theirs = note && textOf(note.value as RowValues[Field])
        return theirs === shown(field) ? undefined : theirs
    }
    const draw = () => act(() => page.rerender(element()))
    /** A field with the value of the row is no change of the user, but for one that the server can have changed. */
    const forget = () => {
        const { save, known, began, lost } = all[at]
        if (save || isLoading) return
        for (const field of FIELDS)
            if (!lost.has(field) && shown(field) === textOf(known[field])) began.delete(field)
    }
    /** The row comes, and tells what became of the lost values. */
    const take = (mine: Mine, values: RowValues) => {
        for (const [field, sent] of mine.lost) {
            if (isSame(values[field], mine.live[field])) continue
            mine.lost.delete(field)
            // The user knows the value that they sent
            if (sent.some(value => isSame(value, values[field])))
                mine.began.set(field, textOf(values[field]))
        }
        Object.assign(mine, { live: values, known: values })
    }
    /** The store took the save back. A user who typed over their own value saw the one that the save replaced. */
    const takeBack = (mine: Mine, changes: Partial<RowValues>) => {
        for (const field of Object.keys(changes) as Field[])
            if (mine.began.get(field) === textOf(changes[field]))
                mine.began.set(field, textOf(mine[isOptimistic ? 'live' : 'known'][field]))
        // A late row can lack an earlier save that got its answer, and the user knows that one
        if (isOptimistic) mine.known = mine.live
    }
    const begin = (field: Field) => {
        const { began, known } = all[at]
        if (!began.has(field)) began.set(field, isLoading ? '' : textOf(known[field]))
    }
    /** The live query of a store with late rows can be late here too. */
    const look = () => {
        looks += 1
        if (!isOptimistic) return
        take(all[at], server[at])
        draw()
    }
    /** The rows of a look are drawn at the end of the first `act`, as in the app. */
    const press = async () => {
        let changes: Partial<RowValues> | null | undefined
        await act(async () => {
            void hook()
                .changes()
                .then(found => {
                    changes = found
                })
            for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
        })
        await act(() => vi.advanceTimersByTimeAsync(1))
        if (changes === undefined) throw new Error(`${name}: the press did not end`)
        return changes
    }
    const notesNow = () => Object.fromEntries(FIELDS.map(f => [f, noted(f)]))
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
            isLoading || (!all[at].save && FIELDS.some(f => !isSame(rows[at][f], all[at].live[f]))),
        changed: () => [...all[at].began.keys()],
        type: async (field: Field, text: string) => {
            begin(field)
            // After the first save, the form checks each input, and tells its state after that
            await act(async () => {
                if (field === 'files') {
                    const files = text.split(' ').filter(Boolean)
                    hook().form.setValue(field, files, { shouldDirty: true })
                    return
                }
                fireEvent.change(input(field), { target: { value: text } })
                fireEvent.blur(input(field))
            })
            forget()
        },
        /** Takes the value of `d` away, as a choice does: the form gets null and no empty text. */
        clear: async () => {
            begin('d')
            await act(async () => hook().form.setValue('d', null, { shouldDirty: true }))
            forget()
        },
        /** Each input of the line draws the field of the one next to it. */
        turn: () => {
            order = ORDERS[(ORDERS.indexOf(order) + 1) % ORDERS.length]
            draw()
        },
        /** No answer comes, and the store gives the save up. */
        loseAnswer: (row: RowName, isTaken: boolean) => {
            const mine = all[row]
            // The user knows the value that they saved
            if (isTaken && !mine.hasLeft)
                for (const field of Object.keys(mine.save ?? {}) as Field[])
                    mine.began.set(field, textOf(mine.save?.[field]))
            mine.save = undefined
        },
        /** A field whose save got no answer, with the text that the row had before it. */
        lostField: () => {
            const [field] = all[at].lost.keys()
            return field && { field, old: textOf(all[at].live[field]) }
        },
        settle: forget,
        go: (row: RowName, values: RowValues, isLoaded: boolean) => {
            all[at].began.clear()
            all[at].lost.clear()
            all[at].hasLeft = true
            at = row
            isLoading = !isLoaded
            if (!all[at].save) all[at].live = values
            all[at].known = stored()
            draw()
            forget()
        },
        sync: (values: RowValues) => {
            isLoading = false
            // A row that comes during a save is the one before it
            if (!all[at].save) take(all[at], values)
            draw()
            forget()
        },
        /** The client gives the save up: the store takes it back, and the form learns that the server can have it. */
        giveUp: (row: RowName) => {
            const mine = all[row]
            const { save: changes, lost } = mine
            if (!changes) throw new Error(`${name}: no save of ${row}`)
            mine.save = undefined
            takeBack(mine, changes)
            draw()
            const error = new FerrobaseError('unknown_outcome', 'No')
            act(() => hook().onError(Object.assign(error, { rows: [{ look }] }), changes))
            if (!mine.hasLeft)
                for (const field of Object.keys(changes) as Field[])
                    lost.set(field, [...(lost.get(field) ?? []), changes[field]])
            if (row === at) forget()
        },
        startSave: async () => {
            const { began, lost } = all[at]
            const hasLost = lost.size > 0
            let before = notesNow()
            looks = 0
            let changes = await press()
            expect(looks > 0, `${name} looks at the server`).toBe(hasLost)
            if (!changes) {
                const now = notesNow()
                const isNew = FIELDS.some(f => now[f] !== undefined && now[f] !== before[f])
                expect(isNew, `${name} saves nothing, and sees why`).toBe(true)
                // The user saw it
                before = now
                changes = await press()
            }
            if (!changes) throw new Error(`${name}: no changes`)
            const { known } = all[at]
            for (const field of Object.keys(changes) as Field[]) {
                const what = `${name} writes ${field}`
                expect(began.has(field), `${what}, which the user did not change`).toBe(true)
                // A write leaves `undefined` out
                expect(changes[field], `${what} with nothing`).toBeDefined()
                // The user knows the value that the save replaces: they typed over it, or a note has it
                const seen = [began.get(field), before[field]]
                expect(seen, `${what} over a value with no note`).toContain(textOf(known[field]))
            }
            // Also with the value of the row: the server can have the lost one
            for (const field of all[at].lost.keys())
                expect(changes, `${name} does not write ${field}`).toHaveProperty(field)
            if (Object.keys(changes).length === 0) return
            Object.assign(all[at], { save: changes, hasLeft: false })
            draw()
        },
        answer: (row: RowName, values: RowValues, isRefused: boolean) => {
            const mine = all[row]
            const { save: changes } = mine
            if (!changes) throw new Error(`${name}: no save of ${row}`)
            mine.save = undefined
            if (isRefused) {
                takeBack(mine, changes)
                draw()
                act(() => hook().onError(new FerrobaseError('forbidden', 'No'), changes))
            } else {
                if (!mine.hasLeft) {
                    for (const field of Object.keys(changes) as Field[]) {
                        mine.lost.delete(field)
                        mine.began.set(field, textOf(changes[field]))
                    }
                    mine.known = { ...mine.known, ...changes }
                }
                // The answer of the store of the app brings the row of the server. Else it comes later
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
        },
    }
}
type Person = ReturnType<typeof startPerson>

/** Without a save, a field that the user did not change has the value of the row, and no note. */
function check(person: Person, row: RowValues | undefined, when: string) {
    for (const field of FIELDS) {
        if (person.changed().includes(field)) continue
        const at = `${person.name} ${when}: ${field}`
        expect(person.shown(field), at).toBe(textOf(row?.[field]))
        expect(person.noted(field), at).toBeUndefined()
    }
    expect(person.isDirty(), `${person.name} ${when} is dirty`).toBe(person.changed().length > 0)
}

async function run(seed: number, kind: Kind) {
    const random = randomOf(seed)
    const rows: Rows = {
        r1: { a: 'one', b: 'one', c: 'one', d: undefined, files: [] },
        r2: { a: 'four', b: 'five', c: 'six', d: 'seven', files: ['eight', 'nine'] },
    }
    const people = ['A', 'B'].map(name => startPerson(name, rows, kind))
    const steps: string[] = []
    const answer = (person: Person, row: RowName, isRefused: boolean) => {
        if (!isRefused) rows[row] = { ...rows[row], ...person.saveOf(row) }
        person.answer(row, rows[row], isRefused)
    }
    /** The client tells that no answer came. The server can have the save or not. */
    const giveUp = (person: Person, row: RowName) => {
        const isTaken = random(2) === 0
        steps.push(`${person.name} loses the answer for ${row}${isTaken ? ', taken' : ''}`)
        if (isTaken) rows[row] = { ...rows[row], ...person.saveOf(row) }
        person.giveUp(row)
    }
    /** Each save on its way gets no answer for minutes. The server can have it or not. */
    const loseAnswers = () => {
        for (const person of people) {
            for (const row of ROWS) {
                const save = person.saveOf(row)
                if (!save) continue
                const isTaken = random(2) === 0
                steps.push(`${person.name} gets no answer for ${row}${isTaken ? ', taken' : ''}`)
                if (isTaken) rows[row] = { ...rows[row], ...save }
                person.loseAnswer(row, isTaken)
            }
        }
        for (const person of people) person.sync(rows[person.at()])
        act(() => vi.advanceTimersByTime(UNANSWERED_SAVE_MS + 10))
        for (const person of people) {
            person.settle()
            check(person, rows[person.at()], 'after minutes')
        }
    }
    /** After a lost answer, the user often types the old text again. */
    const toType = (person: Person) => {
        const lost = random(2) === 0 ? person.lostField() : undefined
        if (lost) return { field: lost.field, text: lost.old }
        return { field: FIELDS[random(FIELDS.length)], text: TEXTS[random(TEXTS.length)] }
    }
    const step = async () => {
        const person = people[random(people.length)]
        const what = random(10)
        if (what < 2) {
            const { field, text } = toType(person)
            steps.push(`${person.name} types "${text}" in ${field}`)
            await person.type(field, text)
        } else if (what === 2 && !person.saveOf(person.at()) && !person.isLoading()) {
            steps.push(`${person.name} saves`)
            await person.startSave()
        } else if (what === 3) {
            const row = ROWS.find(name => person.saveOf(name))
            if (!row) return
            if (random(3) === 0) return giveUp(person, row)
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
        } else if (what === 7 && random(4) === 0) {
            loseAnswers()
        } else if (what === 8 && !person.isLoading() && person.shown('d')) {
            steps.push(`${person.name} takes d away`)
            await person.clear()
        } else if (what === 9) {
            steps.push(`${person.name} turns the inputs`)
            person.turn()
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
