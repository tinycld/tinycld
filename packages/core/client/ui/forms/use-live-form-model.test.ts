// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { z } from '@tinycld/core/client/ui/form'
import { ANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useLiveForm } from './use-live-form'

// Two people edit one row at the same time, each with the real hook, over one database. Each seed is one random order of
// their acts and of the answers. For a long run, see SEEDS and FROM; ONE runs one seed. A failure gives its steps.

const { FORM_MODEL_SEEDS, FORM_MODEL_FROM, FORM_MODEL_ONE } = process.env
const SEEDS = Number(FORM_MODEL_SEEDS ?? 40)
const FROM = Number(FORM_MODEL_FROM ?? 1)
const STEPS = 40

const schema = z.object({ a: z.string().trim(), b: z.string(), c: z.string() })
type Values = z.infer<typeof schema>
type Field = keyof Values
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

interface Save {
    changes: Partial<Values>
    isAnswered: boolean
}

function startPerson(name: string, first: Values, { isOptimistic }: Kind) {
    /** What the user can know of the server: the live row, with each own save that it still lacks. */
    let known = first
    let live = first
    let save: Save | undefined
    /** The value of the row that the user saw when they began to change the field. Its keys are the changed fields. */
    const began = new Map<Field, string>()
    const store = () => (isOptimistic && save ? { ...live, ...save.changes } : live)
    const hook = renderHook(
        ({ values }) => {
            const live = useLiveForm({ schema, name: 'row', values })
            return { ...live, isRead: live.form.formState.isDirty }
        },
        { initialProps: { values: first } }
    )
    const { control } = hook.result.current.form
    const shown = (field: Field) => hook.result.current.form.getValues(field)
    /** The note that the input draws: none for the value that the user has too. */
    const noted = (field: Field) => {
        const theirs = fieldNotesOf(control, field)?.theirs?.value
        return theirs === shown(field) ? undefined : theirs
    }
    const draw = () => act(() => hook.rerender({ values: store() }))
    /** A field with the value of the row is no change of the user. */
    const forget = () => {
        for (const field of FIELDS) if (!save && shown(field) === known[field]) began.delete(field)
    }
    return {
        name,
        hook,
        shown,
        noted,
        isBusy: () => save !== undefined,
        isBehind: (row: Values) => !save && FIELDS.some(f => row[f] !== live[f]),
        changed: () => [...began.keys()],
        saved: () => save,
        type: (field: Field, text: string) => {
            if (!began.has(field)) began.set(field, known[field])
            act(() => hook.result.current.form.setValue(field, text, { shouldDirty: true }))
            forget()
        },
        settle: forget,
        sync: (row: Values) => {
            live = row
            known = row
            draw()
            forget()
        },
        startSave: async () => {
            const before = Object.fromEntries(FIELDS.map(f => [f, noted(f)]))
            const changes = await act(() => hook.result.current.changes())
            if (!changes) throw new Error(`${name}: no changes`)
            for (const field of Object.keys(changes) as Field[]) {
                const at = `${name} writes ${field}`
                expect(began.has(field), `${at}, which the user did not change`).toBe(true)
                // The user knows the value that the save replaces: they typed over it, or a note has it
                const seen = [began.get(field), before[field]]
                expect(seen, `${at} over a value with no note`).toContain(known[field])
            }
            if (Object.keys(changes).length === 0) return
            save = { changes, isAnswered: false }
            draw()
        },
        answer: (row: Values, isRefused: boolean) => {
            const { changes } = save as Save
            save = undefined
            if (isRefused) {
                draw()
                act(() =>
                    hook.result.current.onError(new FerrobaseError('forbidden', 'No'), changes)
                )
            } else {
                for (const [field, value] of Object.entries(changes) as [Field, string][])
                    began.set(field, value)
                // The answer of the store of the app brings the row of the server. Else it comes later
                known = { ...known, ...changes }
                if (isOptimistic) {
                    live = row
                    known = row
                }
                let isClean = false
                act(() => {
                    isClean = hook.result.current.markSaved(changes).isClean
                    if (isOptimistic) hook.rerender({ values: store() })
                })
                // A dialog closes then, and drops what the form still has
                if (isClean) expect(hook.result.current.isDirty, `${name} closes`).toBe(false)
            }
            forget()
        },
    }
}

async function run(seed: number, kind: Kind) {
    const random = randomOf(seed)
    let row: Values = { a: 'one', b: 'one', c: 'one' }
    const people = ['A', 'B'].map(name => startPerson(name, row, kind))
    const steps: string[] = []
    const answer = (person: (typeof people)[number], isRefused: boolean) => {
        if (!isRefused) row = { ...row, ...person.saved()?.changes }
        person.answer(row, isRefused)
    }
    const step = async () => {
        const person = people[random(people.length)]
        const what = random(6)
        if (what < 2) {
            const [field, text] = [FIELDS[random(FIELDS.length)], TEXTS[random(TEXTS.length)]]
            steps.push(`${person.name} types "${text}" in ${field}`)
            person.type(field, text)
        } else if (what === 2 && !person.isBusy()) {
            steps.push(`${person.name} saves`)
            await person.startSave()
        } else if (what === 3 && person.isBusy()) {
            const isRefused = random(3) === 0
            steps.push(`${person.name} gets ${isRefused ? 'a refusal' : 'the answer'}`)
            answer(person, isRefused)
        } else if (what > 3 && person.isBehind(row)) {
            steps.push(`${person.name} gets the live row`)
            person.sync(row)
        }
    }
    try {
        for (let i = 0; i < STEPS; i += 1) await step()
        steps.push('the end')
        for (const person of people) if (person.isBusy()) answer(person, false)
        for (const person of people) person.sync(row)
        // Until then, a row that another person set back looks like a row that lacks the save
        act(() => vi.advanceTimersByTime(ANSWERED_SAVE_MS + 10))
        for (const person of people) person.settle()
        for (const person of people) {
            for (const field of FIELDS) {
                const at = `${person.name} at the end: ${field}`
                if (person.changed().includes(field)) continue
                expect(person.shown(field), at).toBe(row[field])
                expect(person.noted(field), at).toBeUndefined()
            }
            const { isDirty } = person.hook.result.current
            expect(isDirty, `${person.name} is dirty`).toBe(person.changed().length > 0)
        }
    } catch (error) {
        throw new Error(`seed ${seed}, ${kind.name}:\n${steps.join('\n')}`, { cause: error })
    } finally {
        for (const { hook } of people) hook.unmount()
    }
}

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    vi.useRealTimers()
})

const KINDS: Kind[] = [
    { name: 'the store of the app', isOptimistic: true },
    { name: 'late live rows', isOptimistic: false },
]

it.each(KINDS)('two people and one row: $name', async kind => {
    if (FORM_MODEL_ONE) return run(Number(FORM_MODEL_ONE), kind)
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await run(seed, kind)
})
