// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import {
    ANSWERED_SAVE_MS,
    UNANSWERED_SAVE_MS,
} from '@tinycld/core/shared/internal/lib/forms/live-draft'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import { type PatchResult, useEditFromChoices } from './use-form-edit'

// The answers to the saves of an edit form: to which save and record each one belongs, how long the form waits for one,
// and the positions that a save gives to the rows.

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }
const line = (id: string, qty = 1): TableRow => ({
    id,
    item: `item ${id}`,
    qty,
    rate: 1,
    amount: qty,
})
const [a, b, c, d, x, y] = ['a', 'b', 'c', 'd', 'x', 'y'].map(id => line(id))

interface Props {
    id?: string
    name?: string
    lines: TableRow[]
    /** The stored positions of the lines. */
    at?: Record<string, number>
}

const useEdit = ({ id = 'w1', name = 'N', lines, at }: Props) =>
    useEditFromChoices(
        orders,
        orderFormHost,
        { id, name, subtotal: 2, form: 'o1', fields: {} },
        ctx,
        {},
        orderTables(lines, at)
    )
const start = (initialProps: Props) => renderHook(useEdit, { initialProps })
type Hook = ReturnType<typeof start>

const set = (h: Hook, key: string, value: unknown) =>
    act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
const linesOf = (h: Hook) => h.result.current.form.getValues('lines') as TableRow[]
const idsOf = (h: Hook) => linesOf(h).map(row => row.id)
const patch = async (h: Hook): Promise<PatchResult> => {
    const result = await act(() => h.result.current.patch())
    if (!result) throw new Error('the patch was refused')
    return result
}
const planOf = ({ tableWrites: { lines } }: Omit<PatchResult, 'written'>) => ({
    insert: (lines?.insert ?? []).map(({ row, position }) => [row.id, position]),
    update: (lines?.update ?? []).map(({ id, cells, position }) => [id, cells, position]),
    remove: lines?.remove ?? [],
})
const NOTHING = { insert: [], update: [], remove: [] }

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    forgetSaves()
    vi.useRealTimers()
    vi.restoreAllMocks()
})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('an answer belongs to the record and the save that it came from', () => {
    const w2 = { id: 'w2', name: 'Other', lines: [x, y] }

    for (const isSaved of [true, false])
        it(`an answer of the record before (${isSaved ? 'saved' : 'refused'}) changes nothing in the next one`, async () => {
            const h = start({ lines: [a, b] })
            set(h, 'lines.0.qty', 3)
            set(h, 'name', 'Mine')
            const { written } = await patch(h)
            h.rerender(w2)
            act(() => {
                if (isSaved) h.result.current.markSaved(written)
                else h.result.current.markFailed(written)
            })
            expect(h.result.current.form.getValues('name')).toBe('Other')
            expect(linesOf(h)).toEqual([x, y])
            expect(h.result.current.form.formState.isDirty).toBe(false)
            set(h, 'lines.0.qty', 4)
            const next = await patch(h)
            expect(next.columns).toEqual({})
            const update = [['x', { qty: 4, amount: 4 }, undefined]]
            expect(planOf(next)).toEqual({ ...NOTHING, update })
        })

    it('a refusal of the record before does not end a save of the next one', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [a, b, d])
        const first = await patch(h)
        h.rerender(w2)
        set(h, 'lines', [x, y, c])
        await patch(h)
        act(() => h.result.current.onError(new Error('refused'), first))
        // The save of w2 is still on its way, so its new row is not inserted again
        expect(planOf(await patch(h)).insert).toEqual([])
    })

    it('the form that comes back to a record does not know the answer of the visit before', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [a])
        const { written } = await patch(h)
        h.rerender(w2)
        h.rerender({ lines: [a, b] })
        act(() => h.result.current.markSaved(written))
        expect(idsOf(h)).toEqual(['a', 'b'])
        set(h, 'name', 'Mine')
        expect((await patch(h)).tableWrites).toEqual({})
    })

    it('an object that is not of a save changes nothing', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.0.qty', 3)
        const { written } = await patch(h)
        act(() => h.result.current.markSaved({ ...written }))
        expect(h.result.current.form.getFieldState('lines').isDirty).toBe(true)
        expect(linesOf(h)[0].qty).toBe(3)
    })

    it('a second answer to one save changes nothing', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [a])
        const { written } = await patch(h)
        act(() => h.result.current.markSaved(written))
        h.rerender({ lines: [a] })
        // Another person puts the row back
        h.rerender({ lines: [a, b] })
        act(() => h.result.current.markSaved(written))
        expect(idsOf(h)).toEqual(['a', 'b'])
    })
})

describe('a line that another person removes', () => {
    it('stays while its save has no answer, and goes with the answer', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        const { written } = await patch(h)
        h.rerender({ lines: [a, line('b', 7)] })
        h.rerender({ lines: [a] })
        expect(idsOf(h)).toEqual(['a', 'b'])
        act(() => h.result.current.markSaved(written))
        expect(idsOf(h)).toEqual(['a'])
        expect(fieldNotesOf(h.result.current.form.control, 'lines')).toBeUndefined()
        expect(planOf(await patch(h))).toEqual(NOTHING)
    })

    it('is never removed by a save when it comes back', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        const { written } = await patch(h)
        h.rerender({ lines: [a] })
        act(() => h.result.current.markSaved(written))
        h.rerender({ lines: [a, line('b', 7)] })
        expect(idsOf(h)).toEqual(['a', 'b'])
        set(h, 'lines.0.qty', 2)
        expect(planOf(await patch(h)).remove).toEqual([])
    })

    it('stays when a second save on its way adds it again', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        const first = await patch(h)
        h.rerender({ lines: [a] })
        expect(planOf(await patch(h)).insert).toEqual([['b', 1]])
        act(() => h.result.current.markSaved(first.written))
        expect(idsOf(h)).toEqual(['a', 'b'])
        set(h, 'name', 'Mine')
        expect(planOf(await patch(h)).remove).toEqual([])
    })

    it('takes the cells of the person who adds it again before the save of the user does', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        h.rerender({ lines: [a] })
        const { written } = await patch(h)
        // The row is there again, so the database refuses the insert
        h.rerender({ lines: [a, { ...b, item: 'theirs' }] })
        act(() => h.result.current.markFailed(written))
        const { update } = planOf(await patch(h))
        expect(update).toEqual([['b', { qty: 7, amount: 7 }, undefined]])
    })

    it('has no message while a save adds it again, and has it again when the save is refused', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        h.rerender({ lines: [a] })
        const notes = () => fieldNotesOf(h.result.current.form.control, 'lines')
        expect(notes()).toBeDefined()
        const { written } = await patch(h)
        h.rerender({ lines: [a], name: 'Theirs' })
        expect(notes()).toBeUndefined()
        act(() => h.result.current.markFailed(written))
        expect(notes()).toBeDefined()
    })

    it('stays when the save that adds it is refused and the store still shows a later edit of it', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        h.rerender({ lines: [a] })
        const { written } = await patch(h)
        h.rerender({ lines: [a, line('b', 7)] })
        set(h, 'lines.1.qty', 8)
        await patch(h)
        h.rerender({ lines: [a, line('b', 8)] })
        act(() => h.result.current.markFailed(written))
        h.rerender({ lines: [a] })
        // The patch fills the computed cells, so the amount is not a part of this
        expect(linesOf(h).map(({ id, qty }) => [id, qty])).toEqual([
            ['a', 1],
            ['b', 8],
        ])
        expect(planOf(await patch(h)).insert).toEqual([['b', 1]])
    })

    it('comes back with no edit of the user, who had changed it, saved it and removed it', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        const { written } = await patch(h)
        set(h, 'lines', [a])
        h.rerender({ lines: [a] })
        // Another person adds it again, and then the database takes the first save
        h.rerender({ lines: [a, b] })
        act(() => h.result.current.markSaved(written))
        expect(planOf(await patch(h))).toEqual(NOTHING)
        h.rerender({ lines: [a, line('b', 7)] })
        expect(linesOf(h)).toEqual([a, line('b', 7)])
    })

    it('stays when the user changed it again after the save', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.1.qty', 7)
        const { written } = await patch(h)
        set(h, 'lines.1.qty', 8)
        h.rerender({ lines: [a] })
        act(() => h.result.current.markSaved(written))
        expect(linesOf(h).map(({ id, qty }) => [id, qty])).toEqual([
            ['a', 1],
            ['b', 8],
        ])
        expect(planOf(await patch(h)).insert).toEqual([['b', 1]])
    })
})

describe('the limits', () => {
    it('after the limit of an answered save the live rows win, with no other change', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [a])
        const { written } = await patch(h)
        h.rerender({ lines: [a] })
        // Another person puts the row back before the answer
        h.rerender({ lines: [a, line('b', 7)] })
        act(() => h.result.current.markSaved(written))
        expect(idsOf(h)).toEqual(['a'])
        await wait(ANSWERED_SAVE_MS + 10)
        expect(linesOf(h)).toEqual([a, line('b', 7)])
        expect(h.result.current.form.formState.isDirty).toBe(false)
    })

    it('after the limit of a save with no answer its rows are not on their way any more', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.0.qty', 3)
        await patch(h)
        h.rerender({ lines: [line('a', 3), b] })
        expect(h.result.current.form.getFieldState('lines').isDirty).toBe(true)
        await wait(UNANSWERED_SAVE_MS + 10)
        expect(h.result.current.form.getFieldState('lines').isDirty).toBe(false)
    })

    it('a refused edit is in the next save, also before the store takes it back', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [line('a', 3), b, d])
        const { written } = await patch(h)
        h.rerender({ lines: [line('a', 3), b, d] })
        act(() => h.result.current.markFailed(written))
        expect(planOf(await patch(h))).toEqual({
            insert: [['d', 2]],
            update: [['a', { qty: 3, amount: 3 }, undefined]],
            remove: [],
        })
    })

    describe('a save that is refused after the limit', () => {
        const LATE = UNANSWERED_SAVE_MS + 10

        /** A changed cell, a new row, a removed row and a new name, which the store shows until the refusal. */
        async function startLate() {
            const h = start({ lines: [a, b, c] })
            set(h, 'lines', [line('a', 3), c, d])
            set(h, 'name', 'Mine')
            const { written } = await patch(h)
            h.rerender({ name: 'Mine', lines: [line('a', 3), c, d] })
            await wait(LATE)
            expect(h.result.current.form.formState.isDirty).toBe(false)
            return { h, refuse: () => act(() => h.result.current.markFailed(written)) }
        }
        const takeBack = (h: Hook) => h.rerender({ lines: [a, b, c] })

        for (const isAnswerFirst of [true, false])
            it(`has its edits back (${isAnswerFirst ? 'answer' : 'store'} first)`, async () => {
                const { h, refuse } = await startLate()
                const steps = [refuse, () => takeBack(h)]
                for (const step of isAnswerFirst ? steps : steps.reverse()) step()
                expect(idsOf(h)).toEqual(['a', 'c', 'd'])
                expect(h.result.current.form.getValues('name')).toBe('Mine')
                const next = await patch(h)
                expect(next.columns).toEqual({ name: 'Mine' })
                expect(planOf(next)).toMatchObject({ insert: [['d', 2]], remove: ['b'] })
                expect(next.tableWrites.lines.update[0]).toMatchObject({
                    id: 'a',
                    cells: { qty: 3 },
                })
            })

        it('does not write over a newer edit or a newer save', async () => {
            const { h, refuse } = await startLate()
            set(h, 'lines.0.qty', 4)
            const second = await patch(h)
            act(() => h.result.current.markSaved(second.written))
            h.rerender({ name: 'Mine', lines: [line('a', 4), c, d] })
            set(h, 'name', 'Newer')
            refuse()
            expect(linesOf(h)[0].qty).toBe(4)
            expect(h.result.current.form.getValues('name')).toBe('Newer')
        })

        it('that the server took after all changes nothing', async () => {
            const h = start({ lines: [a, b] })
            set(h, 'lines.0.qty', 3)
            const { written } = await patch(h)
            await wait(LATE)
            h.rerender({ lines: [line('a', 5), b] })
            const before = linesOf(h)
            act(() => h.result.current.markSaved(written))
            expect(linesOf(h)).toEqual(before)
        })
    })

    it('no timer is left after the unmount, also when the answer comes after it', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines.0.qty', 3)
        const { written } = await patch(h)
        expect(vi.getTimerCount()).toBe(1)
        h.unmount()
        expect(vi.getTimerCount()).toBe(0)
        h.result.current.markSaved(written)
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('two saves at one time', () => {
    it('the second one plans after the first, so a new row is inserted one time', async () => {
        const h = start({ lines: [a, b] })
        set(h, 'lines', [a, b, d])
        const { patch: press } = h.result.current
        const [first, second] = await act(() => Promise.all([press(), press()]))
        expect(first && planOf(first).insert).toEqual([['d', 2]])
        expect(second && planOf(second).insert).toEqual([])
    })
})

describe('the stored positions', () => {
    it('the next save puts right the positions of two savers, and a line at the end is the last one', async () => {
        const h = start({ lines: [a, b, c], at: { a: 0, b: 1, c: 3 } })
        set(h, 'lines', [a, b, c, d])
        expect(planOf(await patch(h))).toEqual({
            insert: [['d', 3]],
            update: [['c', {}, 2]],
            remove: [],
        })
    })

    it('two rows with one position get different ones', async () => {
        const h = start({ lines: [a, b, c], at: { a: 0, b: 1, c: 1 } })
        set(h, 'lines.0.qty', 5)
        expect(planOf(await patch(h)).update).toEqual([
            ['a', { qty: 5, amount: 5 }, undefined],
            ['c', {}, 2],
        ])
    })

    it('a position that a save on its way changes is written again when the user moves the row back', async () => {
        const h = start({ lines: [a, b], at: { a: 0, b: 1 } })
        set(h, 'lines', [b, a])
        await patch(h)
        set(h, 'lines', [a, line('b', 2)])
        expect(planOf(await patch(h)).update).toEqual([
            ['a', {}, 0],
            ['b', { qty: 2, amount: 2 }, 1],
        ])
    })

    it('a row of a saved insert has its position before the live rows show it', async () => {
        const h = start({ lines: [a, b], at: { a: 0, b: 1 } })
        set(h, 'lines', [d, a, b])
        const { written } = await patch(h)
        act(() => h.result.current.markSaved(written))
        set(h, 'lines', [a, b, d])
        expect(planOf(await patch(h)).update).toContainEqual(['d', {}, 2])
    })
})

describe('useAutoPatch and the change of the record', () => {
    const DELAY = 300

    function startAuto() {
        const calls: { record: string; split: Omit<PatchResult, 'written'>; end: () => void }[] = []
        const h = renderHook(
            (props: Props) => {
                const edit = useEdit(props)
                const save = (split: Omit<PatchResult, 'written'>) =>
                    new Promise<void>(end => {
                        calls.push({ record: props.id ?? 'w1', split, end })
                    })
                useAutoPatch(edit, save, DELAY)
                return edit
            },
            { initialProps: { lines: [a, b] } as Props }
        )
        return { h, calls }
    }

    it('a change that waits is sent for its own record', async () => {
        const { h, calls } = startAuto()
        set(h, 'lines.0.qty', 3)
        set(h, 'name', 'Mine')
        h.rerender({ id: 'w2', name: 'Other', lines: [x, y] })
        await wait(0)
        const update = [['a', { qty: 3, amount: 3 }, undefined]]
        expect(calls.map(({ record, split }) => [record, split.columns, planOf(split)])).toEqual([
            ['w1', { name: 'Mine' }, { ...NOTHING, update }],
        ])
        await act(async () => calls[0].end())
        await wait(DELAY * 3)
        expect(calls).toHaveLength(1)
        expect(h.result.current.form.getValues('name')).toBe('Other')
        set(h, 'name', 'Third')
        await wait(DELAY)
        expect(calls.slice(1).map(({ record, split }) => [record, split.columns])).toEqual([
            ['w2', { name: 'Third' }],
        ])
    })

    it('a change that waits for a save of its record is sent after that save', async () => {
        const { h, calls } = startAuto()
        set(h, 'lines', [a, b, d])
        await wait(DELAY)
        set(h, 'lines.2.qty', 4)
        h.rerender({ id: 'w2', name: 'Other', lines: [x, y] })
        await wait(0)
        expect(calls).toHaveLength(1)
        await act(async () => calls[0].end())
        await wait(0)
        expect(calls.map(({ record }) => record)).toEqual(['w1', 'w1'])
        expect(planOf(calls[1].split)).toEqual({
            ...NOTHING,
            update: [['d', { qty: 4, amount: 4 }, undefined]],
        })
        expect(idsOf(h)).toEqual(['x', 'y'])
    })

    it('a wrong value that waits is not sent, and gives no error in the next record', async () => {
        const { h, calls } = startAuto()
        set(h, 'lines.0.item', '')
        h.rerender({ id: 'w2', name: 'Other', lines: [x, y] })
        await wait(DELAY)
        expect(calls).toEqual([])
        expect(h.result.current.form.getFieldState('lines').error).toBeUndefined()
    })

    it('a change that waits at the unmount is sent', async () => {
        const { h, calls } = startAuto()
        set(h, 'name', 'Mine')
        h.unmount()
        await vi.advanceTimersByTimeAsync(0)
        expect(calls.map(({ split }) => split.columns)).toEqual([{ name: 'Mine' }])
    })
})
