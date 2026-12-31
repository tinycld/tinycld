// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    CHANGED_MEANWHILE,
    fieldNotesOf,
    NOT_SAVED_MEANWHILE,
} from '@tinycld/core/client/internal/lib/forms/live-notes'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    gizmos,
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import type { Outcome } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { lostChangeText } from '@tinycld/core/shared/internal/lib/forms/messages'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import { type PatchResult, useEditFromChoices } from './use-form-edit'
import { useFormState } from './use-form-state'

// A save of an edit form gets no answer, and the store takes it back. The server can have it, so what the user types
// then is a change against both: the value that the store shows, and the one that was sent.

/** A row of a lost write. `look` brings what the server has into the form, and tells what became of the write. */
interface FakeRow {
    id: string
    look: () => Outcome | Promise<Outcome>
}

vi.mock('@tinycld/core/client/internal/lib/lost-writes', () => ({
    watchLostWrites: () => {},
    lostRowsOf: (error: { rows?: FakeRow[] }) => error.rows ?? [],
    readLostRows: async (
        rows: FakeRow[],
        work: (outcomes: Map<FakeRow, Outcome>) => Promise<unknown>
    ) => work(new Map(await Promise.all(rows.map(async row => [row, await row.look()] as const)))),
}))

const noAnswerFor = (...rows: FakeRow[]) =>
    Object.assign(new FerrobaseError('unknown_outcome', 'the write may or may not be stored'), {
        rows,
    })

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }
const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')
const DELAY = 300

const line = (id: string, qty = 1): TableRow => ({
    id,
    item: `item ${id}`,
    qty,
    rate: 1,
    amount: qty,
})
const [a, b, c] = ['a', 'b', 'c'].map(id => line(id))

interface Props {
    id?: string
    name?: string
    lines: TableRow[]
}

const useEdit = ({ id = 'w1', name = 'N', lines }: Props) =>
    useEditFromChoices(
        orders,
        orderFormHost,
        { id, name, subtotal: 2, form: 'o1', fields: {} },
        ctx,
        {},
        orderTables(lines)
    )
const start = (initialProps: Props) => renderHook(useEdit, { initialProps })
type Hook = ReturnType<typeof start>

const set = (h: Hook, key: string, value: unknown) =>
    act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
const linesOf = (h: Hook) => h.result.current.form.getValues('lines') as TableRow[]
const isDirty = (h: Hook, key = 'lines') => h.result.current.form.getFieldState(key).isDirty
const notesOf = (h: Hook, key = 'lines') => fieldNotesOf(h.result.current.form.control, key)
const patch = async (h: Hook): Promise<PatchResult> => {
    const result = await act(() => h.result.current.patch())
    if (!result) throw new Error('the patch was refused')
    return result
}
const planOf = ({ tableWrites: { lines } }: Omit<PatchResult, 'written'>) => ({
    insert: (lines?.insert ?? []).map(({ row }) => row.id),
    update: (lines?.update ?? []).map(({ id, cells }) => [id, cells]),
    remove: lines?.remove ?? [],
})

let notices: ErrorNotice[] = []
let stopNotices = () => {}
beforeEach(() => {
    vi.useFakeTimers()
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    stopNotices()
    forgetSaves()
    vi.useRealTimers()
    vi.restoreAllMocks()
})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Saves what the form has. No answer comes, and the store shows `stored` again. */
async function loseSave(h: Hook, sent: Props, stored: Props, error: Error = NO_ANSWER) {
    const result = await patch(h)
    h.rerender(sent)
    h.rerender(stored)
    act(() => h.result.current.onError(error, result))
    notices = []
}

/** A press of Save after a lost answer: the look ends after a moment. */
async function pressSave(edit: () => ReturnType<typeof useEditFromChoices>) {
    let result: PatchResult | null | undefined
    act(() => {
        void edit()
            .patch()
            .then(found => {
                result = found
            })
    })
    expect(edit().isReading).toBe(true)
    await wait(1)
    expect(edit().isReading).toBe(false)
    if (result === undefined) throw new Error('the save did not end')
    return result
}

describe('a save after a lost answer looks at the server first', () => {
    const STORED: Props = { lines: [a, b] }

    it.each([
        'Mine',
        'N',
        'Newest',
    ])('and stops for the value of another person: %s', async typed => {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        const look = (): Outcome => {
            h.rerender({ name: 'Theirs', lines: [a, b] })
            return 'changed'
        }
        const error = noAnswerFor({ id: 'w1', look })
        await loseSave(h, { name: 'Mine', lines: [a, b] }, STORED, error)
        set(h, 'name', typed)
        expect(await pressSave(() => h.result.current)).toBeNull()
        expect(notices).toMatchObject([{ body: CHANGED_MEANWHILE }])
        expect(notesOf(h, 'name')?.theirs).toEqual({ value: 'Theirs' })
        expect((await patch(h)).columns).toEqual({ name: typed })
    })

    it('and stops for a cell of another person', async () => {
        const h = start(STORED)
        set(h, 'lines.0.qty', 3)
        const look = (): Outcome => {
            h.rerender({ lines: [line('a', 9), b] })
            return 'changed'
        }
        await loseSave(h, { lines: [line('a', 3), b] }, STORED, noAnswerFor({ id: 'a', look }))
        expect(await pressSave(() => h.result.current)).toBeNull()
        expect(notesOf(h)?.cells).not.toEqual({})
        expect(planOf(await patch(h)).update).toEqual([['a', { qty: 3, amount: 3 }]])
    })

    it('a row that is not there and that the user removed leaves nothing to save', async () => {
        const h = start(STORED)
        set(h, 'lines', [a, b, c])
        const error = noAnswerFor({ id: 'c', look: () => 'notTaken' })
        await loseSave(h, { lines: [a, b, c] }, STORED, error)
        set(h, 'lines', [a, b])
        expect(isDirty(h)).toBe(true)
        expect(await pressSave(() => h.result.current)).toHaveProperty('written', {})
        expect(h.result.current.form.formState.isDirty).toBe(false)
    })

    it('a live value that is still late does not hide the old value that the user typed', async () => {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        const error = noAnswerFor({ id: 'w1', look: () => 'taken' })
        await loseSave(h, { name: 'Mine', lines: [a, b] }, STORED, error)
        set(h, 'name', 'N')
        expect(await pressSave(() => h.result.current)).toMatchObject({ columns: { name: 'N' } })
    })

    it('a field that a rule hides is no change for ever', async () => {
        const base = defaultDefinitionFor(widgetHost)
        const definition = definitionSchema.parse({
            ...base,
            fields: [
                ...base.fields,
                { key: 'count', kind: 'number', page: 'main', label: 'Count', max: 10 },
            ],
            rules: [
                {
                    key: 'r',
                    when: [{ field: 'name', op: 'eq', value: 'Hide' }],
                    actions: [{ action: 'hide', field: 'count' }],
                },
            ],
        })
        const form = { id: 'f2', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        // The limit came after the value
        const start = { id: 'w2', name: 'N', form: 'f2', fields: { count: 50 } }
        const h = renderHook(record => useEditFromChoices(choices, gizmos, record, ctx), {
            initialProps: start,
        })
        const type = (key: string, value: unknown) =>
            act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
        type('count', 3)
        const sent = await act(() => h.result.current.patch())
        const error = noAnswerFor({ id: 'w2', look: () => 'notTaken' })
        act(() => h.result.current.markFailed(sent?.written, error))
        await wait(1)
        type('count', 50)
        type('name', 'Hide')
        const next = await pressSave(() => h.result.current)
        expect(next?.written).toEqual({ name: 'Hide' })
        h.rerender({ ...start, name: 'Hide' })
        act(() => h.result.current.markSaved(next?.written ?? {}))
        expect(h.result.current.form.formState.isDirty).toBe(false)
    })

    it('a field that left the form gets its notice, and the next save looks no more', async () => {
        const base = defaultDefinitionFor(widgetHost)
        const count = { key: 'count', kind: 'number', page: 'main', label: 'Count' }
        const choicesOf = (fields: object[]) => {
            const definition = definitionSchema.parse({
                ...base,
                fields: [...base.fields, ...fields],
            })
            const form = { id: 'f2', definition }
            return { forms: [form], defaultForm: form, isReady: true }
        }
        const record = { id: 'w3', name: 'N', form: 'f2', fields: { count: 2 } }
        const h = renderHook(choices => useEditFromChoices(choices, gizmos, record, ctx), {
            initialProps: choicesOf([count]),
        })
        act(() => h.result.current.form.setValue('count', 3, { shouldDirty: true }))
        const sent = await act(() => h.result.current.patch())
        const look = vi.fn((): Outcome => 'notTaken')
        const error = noAnswerFor({ id: 'w3', look })
        act(() => h.result.current.markFailed(sent?.written, error))
        await wait(1)
        h.rerender(choicesOf([]))
        expect(await pressSave(() => h.result.current)).toHaveProperty('written', {})
        expect(notices.map(({ body }) => body)).toEqual([lostChangeText('Count')])
        expect(await act(() => h.result.current.patch())).toHaveProperty('written', {})
        expect(look).toHaveBeenCalledTimes(1)
        expect(notices).toHaveLength(1)
    })
})

describe('after a lost answer', () => {
    const STORED: Props = { lines: [a, b] }
    const SENT: Props = { name: 'Mine', lines: [line('a', 3), b] }

    /** The user changed the name and a cell, lost the save, and typed the old values again. */
    async function startWithOldValues() {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        set(h, 'lines.0.qty', 3)
        await loseSave(h, SENT, STORED)
        set(h, 'name', 'N')
        set(h, 'lines.0.qty', 1)
        return h
    }

    it('the old values are changes, and a save sends them', async () => {
        const h = await startWithOldValues()
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        const again = await patch(h)
        expect(again.columns).toMatchObject({ name: 'N' })
        // The server can have the total of the other quantity too
        expect(planOf(again)).toEqual({
            insert: [],
            update: [['a', { qty: 1, amount: 1 }]],
            remove: [],
        })
        act(() => h.result.current.markSaved(again.written))
        expect(h.result.current.form.formState.isDirty).toBe(false)
    })

    it('the old values stay when the sent ones come, with no note', async () => {
        const h = await startWithOldValues()
        h.rerender(SENT)
        expect(h.result.current.form.getValues('name')).toBe('N')
        expect(linesOf(h)[0].qty).toBe(1)
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        expect([notesOf(h, 'name'), notesOf(h)]).toEqual([undefined, undefined])
        const again = await patch(h)
        expect(again.columns).toMatchObject({ name: 'N' })
        expect(planOf(again).update).toEqual([['a', { qty: 1, amount: 1 }]])
    })

    it('the sent values make the form clean when they come and the user typed nothing more', async () => {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        set(h, 'lines.0.qty', 3)
        await loseSave(h, SENT, STORED)
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        h.rerender(SENT)
        expect(h.result.current.form.formState.isDirty).toBe(false)
        expect([notesOf(h, 'name'), notesOf(h)]).toEqual([undefined, undefined])
    })

    it('a line that the user added and removed again stays removed when it comes', async () => {
        const h = start(STORED)
        set(h, 'lines', [a, b, c])
        await loseSave(h, { lines: [a, b, c] }, STORED)
        set(h, 'lines', [a, b])
        expect(isDirty(h)).toBe(true)
        // The store has no such line, so the host cannot remove it yet
        expect(planOf(await patch(h)).remove).toEqual([])
        h.rerender({ lines: [a, b, c] })
        expect(linesOf(h).map(({ id }) => id)).toEqual(['a', 'b'])
        expect(isDirty(h)).toBe(true)
        expect(planOf(await patch(h))).toEqual({ insert: [], update: [], remove: ['c'] })
    })

    it('a line that the user removed and put back is added again when it goes', async () => {
        const h = start(STORED)
        set(h, 'lines', [a])
        await loseSave(h, { lines: [a] }, STORED)
        set(h, 'lines', [a, b])
        h.rerender({ lines: [a] })
        expect(linesOf(h).map(({ id }) => id)).toEqual(['a', 'b'])
        expect(planOf(await patch(h)).insert).toEqual(['b'])
    })

    it('the state of the form reads the stored values, and not the sign of the lost save', async () => {
        const h = await startWithOldValues()
        const { form, definition } = h.result.current
        if (!definition) throw new Error('no definition')
        const state = renderHook(() =>
            useFormState(definition, orderFormHost, form, ctx, true, undefined, undefined, true)
        )
        expect(state.result.current.computed.subtotal).toBe(2)
        expect(form.getValues('lines')).toHaveLength(2)
    })
})

describe('useAutoPatch after a lost answer', () => {
    function startAuto() {
        const save = vi.fn<(split: Omit<PatchResult, 'written'>) => Promise<void>>()
        save.mockResolvedValue()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const h = renderHook(
            (props: Props) => {
                const edit = useEdit(props)
                useAutoPatch(edit, save, DELAY)
                return edit
            },
            { initialProps: { lines: [a, b] } as Props }
        )
        const columns = () => save.mock.calls.map(([split]) => split.columns.name)
        return { h, save, columns }
    }

    it('the old value that the user types again is sent one time', async () => {
        const { h, save, columns } = startAuto()
        save.mockRejectedValueOnce(NO_ANSWER)
        set(h, 'name', 'Mine')
        await wait(DELAY)
        expect(columns()).toEqual(['Mine'])
        // The form does not send by itself
        await wait(DELAY * 100)
        expect(save).toHaveBeenCalledTimes(1)
        set(h, 'name', 'N')
        await wait(DELAY)
        expect(columns()).toEqual(['Mine', 'N'])
        await wait(DELAY * 100)
        h.unmount()
        await vi.advanceTimersByTimeAsync(0)
        expect(save).toHaveBeenCalledTimes(2)
    })

    it('a value of another person stops the save until the next change', async () => {
        const { h, save, columns } = startAuto()
        const look = (): Outcome => {
            h.rerender({ name: 'Theirs', lines: [a, b] })
            return 'changed'
        }
        save.mockRejectedValueOnce(noAnswerFor({ id: 'w1', look }))
        set(h, 'name', 'Mine')
        await wait(DELAY)
        set(h, 'name', 'Newest')
        // Not in one `act`, which would draw the rows of the look only at its end
        await vi.advanceTimersByTimeAsync(DELAY * 100)
        expect(columns()).toEqual(['Mine'])
        expect(notesOf(h, 'name')?.theirs).toEqual({ value: 'Theirs' })
        expect(notices).toEqual([])
        set(h, 'name', 'Newer')
        await wait(DELAY * 100)
        expect(columns()).toEqual(['Mine', 'Newer'])
    })

    const CHANGES = {
        insert: { key: 'lines', value: [a, b, c], id: 'c' },
        remove: { key: 'lines', value: [a], id: 'b' },
        cell: { key: 'lines.0.qty', value: 3, id: 'a' },
        name: { key: 'name', value: 'Mine', id: 'w1' },
    }
    const LEAVE = {
        unmount: (h: Hook) => h.unmount(),
        'another record': (h: Hook) => h.rerender({ id: 'w2', name: 'Other', lines: [] }),
    }
    // The form gets no live values any more, so only the look tells what became of the save
    describe.each(
        Object.entries(LEAVE)
    )('that the user left before the look: %s', (_name, leaveForm) => {
        const cases = Object.entries(CHANGES).flatMap(([kind, what]) =>
            (['taken', 'notTaken', 'changed'] as const).map(outcome => ({ kind, outcome, what }))
        )
        it.each(cases)('$kind, $outcome', async ({ outcome, what }) => {
            const { h, save } = startAuto()
            save.mockRejectedValueOnce(noAnswerFor({ id: what.id, look: () => outcome }))
            set(h, what.key, what.value)
            await wait(DELAY)
            expect(save).toHaveBeenCalledTimes(1)
            leaveForm(h)
            await wait(DELAY * 100)
            const [first, ...others] = save.mock.calls
            // The same save again, and only when the server does not have it
            expect(others).toEqual(outcome === 'notTaken' ? [first] : [])
            const told = outcome === 'changed' ? [NOT_SAVED_MEANWHILE] : []
            expect(notices.map(({ body }) => body)).toEqual(told)
        })
    })

    it('the row that comes starts no save', async () => {
        const { h, save } = startAuto()
        save.mockRejectedValueOnce(NO_ANSWER)
        set(h, 'name', 'Mine')
        await wait(DELAY)
        h.rerender({ name: 'Mine', lines: [a, b] })
        await wait(DELAY * 100)
        h.unmount()
        await vi.advanceTimersByTimeAsync(0)
        expect(save).toHaveBeenCalledTimes(1)
    })
})

describe('the answer of the server on a field', () => {
    it('leaves the field when a later save succeeds', async () => {
        const h = start({ lines: [a, b] })
        act(() => h.result.current.form.setError('lines', { type: 'server', message: 'Stale' }))
        set(h, 'name', 'Mine')
        let result: PatchResult | null = null
        await act(async () => {
            result = await h.result.current.patch()
        })
        const { written } = result as unknown as PatchResult
        act(() => h.result.current.markSaved(written))
        expect(h.result.current.form.getFieldState('lines').error).toBeUndefined()
    })
})
