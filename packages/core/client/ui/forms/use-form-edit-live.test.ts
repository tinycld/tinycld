// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    asFormHost,
    orderDefinition,
    orderFormHost,
    orderTables,
    storedAs,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { UNANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import type { ChecklistItem, TableRow } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ownErrorOf } from './own-error'
import { useAutoPatch } from './use-auto-patch'
import { type PatchResult, useEditFromChoices } from './use-form-edit'

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }
const record = { id: 'w1', name: 'N', subtotal: 12, form: 'o1', fields: {} }
const a = { id: 'a', item: 'gear', qty: 2, rate: 3, amount: 6 }
const b = { id: 'b', item: 'cog', qty: 1, rate: 6, amount: 6 }
const c = { id: 'c', item: 'nut', qty: 5, rate: 1, amount: 5 }
const d = { id: 'd', item: 'bolt', qty: 1, rate: 1, amount: 1 }
const b7 = { ...b, qty: 7, amount: 42 }

interface Live {
    lines?: TableRow[]
    name?: string
    fields?: Record<string, unknown>
}

const start = (lines: TableRow[] | undefined = [a, b]) =>
    renderHook(
        ({ lines, name = 'N' }: Live) =>
            useEditFromChoices(
                orders,
                orderFormHost,
                { ...record, name },
                ctx,
                {},
                orderTables(lines)
            ),
        { initialProps: { lines } as Live }
    )
type Hook = ReturnType<typeof start>

const set = (h: Hook, key: string, value: unknown) =>
    act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
const linesOf = (h: Hook) => h.result.current.form.getValues('lines') as TableRow[]
const isDirty = (h: Hook, key = 'lines') => h.result.current.form.getFieldState(key).isDirty
const patch = async (h: Hook): Promise<PatchResult> => {
    const result = await act(() => h.result.current.patch())
    if (!result) throw new Error('the patch was refused')
    return result
}
/** The plan in short: the inserted ids, the cells of each update, the removed ids. */
const writesOf = ({ tableWrites }: PatchResult) => ({
    insert: tableWrites.lines?.insert.map(w => w.row.id) ?? [],
    update: Object.fromEntries((tableWrites.lines?.update ?? []).map(u => [u.id, u.cells])),
    remove: tableWrites.lines?.remove ?? [],
})
const NOTHING = { insert: [], update: {}, remove: [] }
const notesOf = (h: Hook, key = 'lines') => fieldNotesOf(h.result.current.form.control, key)

describe('a dirty table and the rows of another client', () => {
    it('an edited cell stays in its row when a row comes in before it', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        h.rerender({ lines: [c, a, b] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['c', 5],
            ['a', 3],
            ['b', 1],
        ])
        expect(writesOf(await patch(h))).toEqual({
            ...NOTHING,
            update: { a: { qty: 3, amount: 9 } },
        })
    })

    it('an edited row that another client removed stays, and its neighbour is not written', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        h.rerender({ lines: [b] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 3],
            ['b', 1],
        ])
        expect(notesOf(h)?.goneRows).toEqual(['a'])
        const writes = writesOf(await patch(h))
        expect(writes).toEqual({ insert: ['a'], update: { b: {} }, remove: [] })
    })

    it('an added row does not set back the rows of another client', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        h.rerender({ lines: [a, b7, c] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 2],
            ['b', 7],
            ['d', 1],
            ['c', 5],
        ])
        expect(writesOf(await patch(h))).toEqual({ insert: ['d'], update: { c: {} }, remove: [] })
    })

    it('a saved row is not inserted again when the table changes before the live rows arrive', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        const first = await patch(h)
        act(() => h.result.current.markSaved(first.written))
        expect(isDirty(h)).toBe(false)
        set(h, 'lines.0.qty', 3)
        expect(writesOf(await patch(h))).toEqual({
            ...NOTHING,
            update: { a: { qty: 3, amount: 9 } },
        })
        h.rerender({ lines: [a, b7] })
        expect(linesOf(h).map(r => r.id)).toEqual(['a', 'b', 'd'])
        expect(writesOf(await patch(h)).insert).toEqual([])
        h.rerender({ lines: [a, b7, d] })
        expect(linesOf(h).map(r => r.id)).toEqual(['a', 'b', 'd'])
        // It arrived, so now another client can remove it
        h.rerender({ lines: [a, b7] })
        expect(linesOf(h).map(r => r.id)).toEqual(['a', 'b'])
    })

    it('a table with no edit follows the live rows', () => {
        const h = start()
        h.rerender({ lines: [c, b7] })
        expect(linesOf(h)).toEqual([c, b7])
        expect(isDirty(h)).toBe(false)
    })

    it('an edit in a row that another client added is an edit', async () => {
        const h = start()
        h.rerender({ lines: [a, b, c] })
        set(h, 'lines.2.qty', 6)
        expect(isDirty(h)).toBe(true)
        expect(writesOf(await patch(h)).update).toEqual({ c: { qty: 6, amount: 6 } })
    })

    it('a cell keeps the exact text of its input when its row moves', async () => {
        const h = start()
        set(h, 'lines.0.qty', '')
        h.rerender({ lines: [c, a, b] })
        expect(linesOf(h).map(r => r.qty)).toEqual([5, '', 1])
        expect(writesOf(await patch(h)).update).toEqual({ a: { qty: null, amount: 0 } })
    })

    it('an error of a cell goes with its row', async () => {
        const h = start()
        set(h, 'lines.0.item', '')
        expect(await act(() => h.result.current.patch())).toBeNull()
        const errorAt = (index: number) =>
            h.result.current.form.getFieldState(`lines.${index}.item`).error?.message
        expect(errorAt(0)).toBe('Item is required')
        h.rerender({ lines: [c, a, b] })
        expect([errorAt(0), errorAt(1)]).toEqual([undefined, 'Item is required'])
        h.rerender({ lines: [c, d, a, b] })
        expect([errorAt(1), errorAt(2)]).toEqual([undefined, 'Item is required'])
    })

    it('an error of the whole table is checked again when the live rows change it', async () => {
        const most = z.unknown().superRefine((values, ctx) => {
            const { lines } = values as { lines: TableRow[] }
            const total = lines.reduce((sum, row) => sum + Number(row.qty), 0)
            if (total > 10)
                ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Too many parts' })
        })
        const h = renderHook(
            ({ lines = [] }: Live) =>
                useEditFromChoices(
                    orders,
                    orderFormHost,
                    record,
                    ctx,
                    {},
                    orderTables(lines),
                    {},
                    most
                ),
            { initialProps: { lines: [a, b] } as Live }
        )
        const { form } = h.result.current
        // With a mounted cell, react-hook-form keeps the error of the table beside those of the cells
        act(() => {
            form.register('lines.0.qty')
        })
        set(h, 'lines.0.qty', 10)
        expect(await act(() => h.result.current.patch())).toBeNull()
        const tableError = () => ownErrorOf(form.getFieldState('lines').error)?.message
        expect(tableError()).toBe('Too many parts')
        await act(async () => h.rerender({ lines: [c, a, b] }))
        expect(tableError()).toBe('Too many parts')
        await act(async () => h.rerender({ lines: [{ ...c, qty: 0, amount: 0 }, a] }))
        expect(tableError()).toBeUndefined()
    })

    it('rows that go back to "not loaded" change nothing', () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        h.rerender({ lines: undefined })
        expect(linesOf(h).map(r => r.qty)).toEqual([3, 1])
    })

    it('rows that load after an edit of another field come in', async () => {
        const h = renderHook(
            ({ lines }: Live) =>
                useEditFromChoices(orders, orderFormHost, record, ctx, {}, orderTables(lines)),
            { initialProps: {} as Live }
        )
        act(() => h.result.current.form.setValue('name', 'M', { shouldDirty: true }))
        h.rerender({ lines: [a, b] })
        expect(h.result.current.form.getValues()).toMatchObject({ name: 'M', lines: [a, b] })
    })

    it('another record starts with its own values', () => {
        const h = renderHook(
            ({ id, name }) =>
                useEditFromChoices(orders, orderFormHost, { ...record, id, name }, ctx),
            { initialProps: { id: 'w1', name: 'N' } }
        )
        act(() => h.result.current.form.setValue('name', 'M', { shouldDirty: true }))
        h.rerender({ id: 'w2', name: 'Other' })
        expect(h.result.current.form.getValues('name')).toBe('Other')
        expect(h.result.current.form.getFieldState('name').isDirty).toBe(false)
    })
})

describe('a wrong number that a rule hides', () => {
    const count = { key: 'count', kind: 'number', page: 'main', label: 'Count' }
    const double = {
        key: 'double',
        kind: 'computed',
        page: 'main',
        label: 'Double',
        expression: { mul: [{ var: 'count' }, 2] },
    }
    const counted = {
        id: 'o1',
        definition: definitionSchema.parse({
            ...orderDefinition,
            fields: [...orderDefinition.fields, count, double],
            rules: [
                {
                    key: 'r1',
                    when: [{ field: 'name', op: 'eq', value: 'Hide' }],
                    actions: [{ action: 'hide', field: 'count' }],
                },
            ],
        }),
    }
    const startCount = () =>
        renderHook(
            (live: Live) =>
                useEditFromChoices(
                    { forms: [counted], defaultForm: counted, isReady: true },
                    orderFormHost,
                    { ...record, name: live.name, fields: live.fields },
                    ctx,
                    {},
                    orderTables([a, b])
                ),
            { initialProps: { name: 'N', fields: { count: 2, double: 4 } } as Live }
        )

    it('is not sent and stays an edit when another client changes the field', async () => {
        const h = startCount()
        set(h, 'count', '1.2,5')
        set(h, 'name', 'Hide')
        h.rerender({ name: 'N', fields: { count: 5, double: 10 } })
        expect(notesOf(h, 'count')?.theirs).toEqual({ value: 5 })
        const result = await patch(h)
        expect(result).toMatchObject({ columns: { name: 'Hide' }, fields: {} })
        expect(result.written).toEqual({ name: 'Hide' })

        // The answer is for the name only: the number is still an edit, with the note
        act(() => h.result.current.markSaved(result.written))
        h.rerender({ name: 'Hide', fields: { count: 6, double: 12 } })
        expect(h.result.current.form.getValues('count')).toBe('1.2,5')
        expect(isDirty(h, 'count')).toBe(true)
        expect(notesOf(h, 'count')?.theirs).toEqual({ value: 6 })
        set(h, 'name', 'Show')
        expect(await act(() => h.result.current.patch())).toBeNull()
        expect(h.result.current.form.getFieldState('count').error?.message).toBe('Enter a number')
    })

    it('a total reads the saved number, also before the live record has it', async () => {
        const h = startCount()
        set(h, 'count', 3)
        const first = await patch(h)
        act(() => h.result.current.markSaved(first.written))
        set(h, 'count', '1.2,5')
        set(h, 'name', 'Hide')
        expect((await patch(h)).fields).toEqual({ count: 3, double: 6 })
    })
})

describe('a table with no input on the screen', () => {
    const hidden = {
        id: 'o1',
        definition: definitionSchema.parse({
            ...orderDefinition,
            rules: [
                {
                    key: 'r1',
                    match: 'all',
                    when: [{ field: 'name', op: 'is', value: 'no lines' }],
                    actions: [{ action: 'hide', field: 'lines' }],
                },
            ],
        }),
    }
    const paged = {
        id: 'o1',
        definition: definitionSchema.parse({
            ...orderDefinition,
            pages: [...orderDefinition.pages, { key: 'more', title: 'More' }],
            fields: orderDefinition.fields.map(f =>
                f.key === 'lines' ? { ...f, page: 'more' } : f
            ),
        }),
    }

    const startWith = (form: typeof hidden) =>
        renderHook(
            ({ lines, name = 'N' }: Live) =>
                useEditFromChoices(
                    { forms: [form], defaultForm: form, isReady: true },
                    orderFormHost,
                    { ...record, name },
                    ctx,
                    {},
                    orderTables(lines)
                ),
            { initialProps: { lines: [a, b] } as Live }
        )

    it('an edit in a table that a rule then hides stays in its row and is saved one time', async () => {
        const h = startWith(hidden)
        const { form } = h.result.current
        // The input of the cell comes and goes
        act(() => {
            form.register('lines.0.qty')
        })
        set(h, 'lines.0.qty', 3)
        act(() => form.unregister('lines.0.qty', { keepValue: true, keepDirty: true }))
        set(h, 'name', 'no lines')
        h.rerender({ lines: [c, a, b7] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['c', 5],
            ['a', 3],
            ['b', 7],
        ])
        const result = await patch(h)
        expect(writesOf(result)).toEqual({ ...NOTHING, update: { a: { qty: 3, amount: 9 } } })
        act(() => h.result.current.markSaved(result.written))
        expect(isDirty(h)).toBe(false)
        expect(writesOf(await patch(h))).toEqual(NOTHING)
        h.rerender({ lines: [{ ...a, qty: 3, amount: 9 }], name: 'no lines' })
        expect(linesOf(h).map(r => r.id)).toEqual(['a'])
    })

    it('a table on a page that the user never opened merges and is saved the same way', async () => {
        const h = startWith(paged)
        set(h, 'lines.0.qty', 3)
        h.rerender({ lines: [b7] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 3],
            ['b', 7],
        ])
        const result = await patch(h)
        expect(writesOf(result)).toEqual({ insert: ['a'], update: { b: {} }, remove: [] })
        act(() => h.result.current.markSaved(result.written))
        expect(isDirty(h)).toBe(false)
        h.rerender({ lines: [{ ...a, qty: 3 }, b] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 3],
            ['b', 1],
        ])
    })
})

describe('what the user is told', () => {
    it('a cell that both changed keeps the text of the user and names the other value', async () => {
        const h = start()
        set(h, 'lines.1.qty', 3)
        h.rerender({ lines: [a, b7] })
        expect(linesOf(h)[1].qty).toBe(3)
        expect(notesOf(h)?.cells).toEqual({ b: { qty: 7 } })
        const result = await patch(h)
        expect(writesOf(result).update).toEqual({ b: { qty: 3, amount: 18 } })
        act(() => h.result.current.markSaved(result.written))
        expect(notesOf(h)).toBeUndefined()
    })

    it('the message goes when the other client takes the change back', () => {
        const h = start()
        set(h, 'lines.1.qty', 3)
        h.rerender({ lines: [a, b7] })
        h.rerender({ lines: [a, b] })
        expect(notesOf(h)).toBeUndefined()
        expect(isDirty(h)).toBe(true)
    })

    it('the cell is clean when the user types the other value', async () => {
        const h = start()
        set(h, 'lines.1.qty', 3)
        h.rerender({ lines: [a, b7] })
        set(h, 'lines.1.qty', 7)
        expect(isDirty(h)).toBe(false)
        expect(writesOf(await patch(h))).toEqual(NOTHING)
    })

    it('a removed line that another client changes stays removed, with a note', async () => {
        const h = start()
        set(h, 'lines', [a])
        h.rerender({ lines: [a, b7] })
        expect(linesOf(h).map(r => r.id)).toEqual(['a'])
        expect(Object.keys(notesOf(h)?.cells ?? {})).toEqual(['b'])
        expect(writesOf(await patch(h)).remove).toEqual(['b'])
    })

    it('the user can remove a line that another client removed, and nothing is written', async () => {
        const h = start()
        set(h, 'lines.1.qty', 3)
        h.rerender({ lines: [a] })
        set(h, 'lines', [linesOf(h)[0]])
        expect(isDirty(h)).toBe(false)
        expect(writesOf(await patch(h))).toEqual(NOTHING)
    })

    it('a field with one value has the same rule', async () => {
        const h = start()
        set(h, 'name', 'mine')
        h.rerender({ lines: [a, b], name: 'theirs' })
        expect(h.result.current.form.getValues('name')).toBe('mine')
        expect(notesOf(h, 'name')?.theirs).toEqual({ value: 'theirs' })
        const result = await patch(h)
        expect(result.columns).toEqual({ name: 'mine' })
        act(() => h.result.current.markSaved(result.written))
        expect(notesOf(h, 'name')).toBeUndefined()
        h.rerender({ lines: [a, b], name: 'mine' })
        h.rerender({ lines: [a, b], name: 'later' })
        expect(h.result.current.form.getValues('name')).toBe('later')
    })
})

describe('a save on its way', () => {
    const edited = { ...a, qty: 3, amount: 9 }

    it('a refused save loses nothing: the edits are dirty and a retry writes them one time', async () => {
        const h = start()
        set(h, 'lines', [{ ...a, qty: 3 }, d])
        await patch(h)
        // The store shows the write at once, and takes it back
        h.rerender({ lines: [edited, d] })
        act(() => h.result.current.onError(new Error('refused')))
        h.rerender({ lines: [a, b] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 3],
            ['d', 1],
        ])
        expect(isDirty(h)).toBe(true)
        expect(notesOf(h)).toBeUndefined()
        const retry = await patch(h)
        expect(writesOf(retry)).toEqual({
            insert: ['d'],
            update: { a: { qty: 3, amount: 9 } },
            remove: ['b'],
        })
        h.rerender({ lines: [edited, d] })
        act(() => h.result.current.markSaved(retry.written))
        expect(isDirty(h)).toBe(false)
        expect(writesOf(await patch(h))).toEqual(NOTHING)
    })

    it('keeps the edit when the roll-back brings a change of another client', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        const { written } = await patch(h)
        h.rerender({ lines: [edited, b] })
        h.rerender({ lines: [{ ...a, qty: 8 }, b] })
        expect(notesOf(h)).toBeUndefined()
        act(() => h.result.current.markFailed(written))
        expect(linesOf(h)[0].qty).toBe(3)
        expect(notesOf(h)?.cells).toEqual({ a: { qty: 8 } })
    })

    it('a change of another client after the save wins, once the save is answered', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        const { written } = await patch(h)
        h.rerender({ lines: [edited, b] })
        h.rerender({ lines: [{ ...a, qty: 8 }, b] })
        act(() => h.result.current.markSaved(written))
        expect(linesOf(h)[0].qty).toBe(8)
        expect(isDirty(h)).toBe(false)
        expect(notesOf(h)).toBeUndefined()
    })

    it('an old live value after the save is not a change, and a removed row does not come back', async () => {
        const h = start()
        set(h, 'lines', [{ ...a, qty: 3 }])
        const { written } = await patch(h)
        act(() => h.result.current.markSaved(written))
        h.rerender({ lines: [a, b, c] })
        expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
            ['a', 3],
            ['c', 5],
        ])
        expect(isDirty(h)).toBe(false)
        expect(notesOf(h)).toBeUndefined()
    })

    // The store shows a write at once, or a host that writes in another way shows it only when it is done
    for (const isShownAtOnce of [true, false])
        it(`a second edit during a save is written one time, with the first ${isShownAtOnce ? 'in' : 'not in'} the live rows`, async () => {
            const h = start()
            set(h, 'lines.0.qty', 3)
            const first = await patch(h)
            // In place, as an input of the cell writes it
            set(h, 'lines.0.qty', 4)
            const live = isShownAtOnce ? [edited, b7] : [a, b7]
            h.rerender({ lines: live })
            act(() => h.result.current.markSaved(first.written))
            expect(isDirty(h)).toBe(true)
            expect(notesOf(h)).toBeUndefined()
            const second = await patch(h)
            expect(writesOf(second).update).toEqual({ a: { qty: 4, amount: 12 } })
            act(() => h.result.current.markSaved(second.written))
            for (const lines of [
                [...live, c],
                [edited, b7],
            ]) {
                h.rerender({ lines })
                expect(linesOf(h)[0].qty).toBe(4)
                expect(isDirty(h)).toBe(false)
            }
            expect(writesOf(await patch(h))).toEqual(NOTHING)
        })

    it('does not insert a row again that the store shows before the answer', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        await patch(h)
        h.rerender({ lines: [a, b, d] })
        set(h, 'lines.2.qty', 2)
        expect(writesOf(await patch(h))).toEqual({
            ...NOTHING,
            update: { d: { qty: 2, amount: 2 } },
        })
    })

    for (const when of ['before', 'after'])
        it(`typing in a new row during its save is one insert and one update, with the first answer ${when} the second save`, async () => {
            const h = start()
            set(h, 'lines', [a, b, d])
            const first = await patch(h)
            set(h, 'lines.2.qty', 2)
            if (when === 'before') act(() => h.result.current.markSaved(first.written))
            const second = await patch(h)
            if (when === 'after') act(() => h.result.current.markSaved(first.written))
            expect(writesOf(first)).toEqual({ ...NOTHING, insert: ['d'] })
            const update = { d: { qty: 2, amount: 2 } }
            expect(writesOf(second)).toEqual({ ...NOTHING, update })
            act(() => h.result.current.markSaved(second.written))
            expect(isDirty(h)).toBe(false)
            // The live rows show nothing, then the first save, then both
            for (const lines of [
                [a, b7],
                [a, b7, d],
                [a, b7, { ...d, qty: 2, amount: 2 }],
            ]) {
                h.rerender({ lines })
                expect(linesOf(h).map(r => [r.id, r.qty])).toEqual([
                    ['a', 2],
                    ['b', 7],
                    ['d', 2],
                ])
                expect(isDirty(h)).toBe(false)
                expect(writesOf(await patch(h))).toEqual(NOTHING)
            }
        })

    it('the answer of the second save can come before that of the first', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        const first = await patch(h)
        set(h, 'lines.2.qty', 2)
        const second = await patch(h)
        act(() => h.result.current.markSaved(second.written))
        act(() => h.result.current.markSaved(first.written))
        expect(isDirty(h)).toBe(false)
        h.rerender({ lines: [a, b, d] })
        expect(linesOf(h)[2].qty).toBe(2)
        expect(writesOf(await patch(h))).toEqual(NOTHING)
    })

    it('a new row whose two saves failed is inserted one time with the last text', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        await patch(h)
        set(h, 'lines.2.qty', 2)
        await patch(h)
        act(() => h.result.current.onError(new Error('refused')))
        const retry = await patch(h)
        expect(writesOf(retry)).toEqual({ ...NOTHING, insert: ['d'] })
        expect(retry.tableWrites.lines.insert[0].row.qty).toBe(2)
    })

    it('a new row that was removed again does not come back when both saves fail', async () => {
        const h = start()
        set(h, 'lines', [a, b, d])
        const first = await patch(h)
        h.rerender({ lines: [a, b, d] })
        set(h, 'lines', [a, b])
        const second = await patch(h)
        h.rerender({ lines: [a, b] })
        act(() => h.result.current.markFailed(first.written))
        act(() => h.result.current.markFailed(second.written))
        h.rerender({ lines: [a, b, c] })
        expect(linesOf(h).map(r => r.id)).toEqual(['a', 'b', 'c'])
        expect(isDirty(h)).toBe(false)
    })

    it('two saves that took a value back do not hide the next change of another client', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        const first = await patch(h)
        act(() => h.result.current.markSaved(first.written))
        set(h, 'lines.0.qty', 2)
        const second = await patch(h)
        act(() => h.result.current.markSaved(second.written))
        h.rerender({ lines: [{ ...a, qty: 3 }, b7] })
        expect(linesOf(h)[0].qty).toBe(3)
    })

    it('an answer after the unmount does no harm', async () => {
        const h = start()
        set(h, 'lines.0.qty', 3)
        const { written } = await patch(h)
        h.unmount()
        expect(() => h.result.current.markSaved(written)).not.toThrow()
        expect(() => h.result.current.markFailed(written)).not.toThrow()
    })

    it('a save with no answer does not stop the merge for ever', async () => {
        vi.useFakeTimers()
        try {
            const h = start()
            set(h, 'lines.0.qty', 3)
            await patch(h)
            h.rerender({ lines: [edited, b] })
            expect(isDirty(h)).toBe(true)
            vi.advanceTimersByTime(UNANSWERED_SAVE_MS + 1)
            h.rerender({ lines: [edited, b7] })
            expect(isDirty(h)).toBe(false)
            h.rerender({ lines: [{ ...a, qty: 8 }, b7] })
            expect(linesOf(h)[0].qty).toBe(8)
        } finally {
            vi.useRealTimers()
        }
    })
})

/** A checklist and a table in the JSON column, a multiple select, a file list, and a list of a host component. */
const listsHost = asFormHost(
    hostDefSchema.parse({
        key: 'gizmos:kit',
        label: 'Kit',
        collection: 'gizmos/kits',
        formColumn: 'form',
        fieldsColumn: 'fields',
        columns: ['name'],
        builtin: [
            { key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true },
            { key: 'steps', label: 'Steps', kind: 'checklist', storage: 'rows' },
        ],
    })
)
const option = (value: string) => ({ value, label: value.toUpperCase() })
const listsForm = {
    id: 'k1',
    definition: definitionSchema.parse({
        version: 1,
        pages: [{ key: 'main', title: 'Main' }],
        fields: [
            { key: 'name', kind: 'builtin', page: 'main', label: 'Name' },
            { key: 'steps', kind: 'builtin', page: 'main', label: 'Steps' },
            { key: 'todo', kind: 'checklist', page: 'main', label: 'To do' },
            {
                key: 'parts',
                kind: 'table',
                page: 'main',
                label: 'Parts',
                columns: [{ key: 'qty', kind: 'number', label: 'Qty' }],
            },
            {
                key: 'tags',
                kind: 'select',
                page: 'main',
                label: 'Tags',
                multiple: true,
                options: ['x', 'y', 'z'].map(option),
            },
            { key: 'files', kind: 'file', page: 'main', label: 'Files', multiple: true },
        ],
    }),
}
const lists = { forms: [listsForm], defaultForm: listsForm, isReady: true }
const item = (id: string, done = false): ChecklistItem => ({ id, text: id, done })

describe('the other array values', () => {
    const startLists = (fields: Record<string, unknown>, steps: ChecklistItem[] = []) =>
        renderHook(
            live =>
                useEditFromChoices(
                    lists,
                    listsHost,
                    { id: 'k', name: 'K', form: 'k1', fields: live.fields },
                    ctx,
                    { steps: storedAs(live.steps) }
                ),
            { initialProps: { fields, steps } }
        )

    it('checklists and a table in the JSON column merge by id', async () => {
        const h = startLists({ todo: [item('p'), item('q')], parts: [{ id: 'r', qty: 1 }] }, [
            item('s'),
        ])
        const { form } = h.result.current
        act(() => {
            form.setValue('todo', [item('p', true), item('q')], { shouldDirty: true })
            form.setValue('steps', [item('s', true)], { shouldDirty: true })
            form.setValue('parts.0.qty' as string, 2, { shouldDirty: true })
        })
        h.rerender({
            fields: {
                todo: [item('n'), item('p'), item('q', true)],
                parts: [
                    { id: 'm', qty: 9 },
                    { id: 'r', qty: 1 },
                ],
            },
            steps: [item('n'), item('s')],
        })
        const result = await act(() => h.result.current.patch())
        expect(result?.fields).toMatchObject({
            todo: [item('n'), item('p', true), item('q', true)],
            parts: [
                { id: 'm', qty: 9 },
                { id: 'r', qty: 2 },
            ],
        })
        expect(result?.rows.steps).toEqual([item('n'), item('s', true)])
        expect(result?.tableWrites).toEqual({
            steps: {
                insert: [],
                update: [
                    { id: 's', cells: { done: true }, before: { row: item('s'), position: 1 } },
                ],
                remove: [],
            },
        })
    })

    it('a saved item of a checklist in rows is not inserted again before the live items have it', async () => {
        const h = startLists({}, [item('s')])
        const { form } = h.result.current
        act(() => form.setValue('steps', [item('s'), item('t')], { shouldDirty: true }))
        const first = await act(() => h.result.current.patch())
        expect(first?.tableWrites.steps.insert.map(w => w.row.id)).toEqual(['t'])
        act(() => {
            if (first) h.result.current.markSaved(first.written)
        })
        act(() => form.setValue('steps', [item('s'), item('t', true)], { shouldDirty: true }))
        const second = await act(() => h.result.current.patch())
        expect(second?.tableWrites.steps).toMatchObject({
            insert: [],
            update: [{ id: 't', cells: { done: true } }],
            remove: [],
        })
    })

    it('a save of a checklist in rows puts its stored positions right', async () => {
        const stored = storedAs([item('p'), item('q')], { p: 0, q: 4 })
        const kit = { id: 'k', name: 'K', form: 'k1', fields: {} }
        const h = renderHook(() =>
            useEditFromChoices(lists, listsHost, kit, ctx, { steps: stored })
        )
        const { form } = h.result.current
        act(() => form.setValue('steps', [item('p', true), item('q')], { shouldDirty: true }))
        const result = await act(() => h.result.current.patch())
        expect(result?.tableWrites.steps.update).toMatchObject([
            { id: 'p', cells: { done: true } },
            { id: 'q', cells: {}, position: 1 },
        ])
    })

    it('a list with no ids is one value', () => {
        const h = startLists({ tags: ['x'], files: ['f1'] })
        const { form } = h.result.current
        act(() => form.setValue('tags', ['x', 'y'], { shouldDirty: true }))
        h.rerender({ fields: { tags: ['z', 'x'], files: ['f2', 'f1'] }, steps: [] })
        expect(form.getValues('tags')).toEqual(['x', 'y'])
        expect(form.getValues('files')).toEqual(['f2', 'f1'])
        expect(fieldNotesOf(form.control, 'tags')?.theirs).toEqual({ value: ['z', 'x'] })
    })

    it('a saved key of the JSON column is not set back by the next save', async () => {
        const h = startLists({ tags: ['x'], files: ['f1'] })
        const { form } = h.result.current
        act(() => form.setValue('tags', ['y'], { shouldDirty: true }))
        const first = await act(() => h.result.current.patch())
        act(() => h.result.current.markSaved(first?.written ?? {}))
        act(() => form.setValue('files', [], { shouldDirty: true }))
        // The live record does not have the first save yet
        const second = await act(() => h.result.current.patch())
        expect(second?.fields).toMatchObject({ tags: ['y'], files: [] })
    })
})

describe('useAutoPatch with a table', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        forgetSaves()
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    const DELAY = 300
    const settle = (ms = DELAY) => act(() => vi.advanceTimersByTimeAsync(ms))

    function startAuto() {
        const answers: { resolve: () => void; reject: (error: Error) => void }[] = []
        const plans: ReturnType<typeof writesOf>[] = []
        const save = (split: Omit<PatchResult, 'written'>) => {
            plans.push(writesOf({ ...split, written: {} }))
            return new Promise<void>((resolve, reject) => answers.push({ resolve, reject }))
        }
        const h = renderHook(
            ({ lines }: { lines: TableRow[] }) => {
                const tables = orderTables(lines)
                const edit = useEditFromChoices(orders, orderFormHost, record, ctx, {}, tables)
                useAutoPatch(edit, save, DELAY)
                return edit
            },
            { initialProps: { lines: [a, b] as TableRow[] } }
        )
        const setQty = (index: number, qty: number) =>
            act(() =>
                h.result.current.form.setValue(`lines.${index}.qty` as string, qty, {
                    shouldDirty: true,
                })
            )
        return { h, answers, plans, setQty }
    }

    it('writes an edit during a save one time, in its row', async () => {
        const { h, answers, plans, setQty } = startAuto()
        setQty(0, 3)
        await settle()
        h.rerender({ lines: [{ ...a, qty: 3, amount: 9 }, b] })
        setQty(1, 4)
        await settle()
        await act(async () => answers[0].resolve())
        h.rerender({ lines: [c, { ...a, qty: 3, amount: 9 }, b] })
        await settle()
        expect(plans).toEqual([
            { ...NOTHING, update: { a: { qty: 3, amount: 9 } } },
            { ...NOTHING, update: { b: { qty: 4, amount: 24 } } },
        ])
        await act(async () => answers[1].resolve())
        h.rerender({ lines: [c, { ...a, qty: 3, amount: 9 }, { ...b, qty: 4, amount: 24 }] })
        await settle(10 * DELAY)
        expect(plans).toHaveLength(2)
    })

    it('a refused save is not sent again until the user changes something', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { h, answers, plans, setQty } = startAuto()
        setQty(0, 3)
        await settle()
        h.rerender({ lines: [{ ...a, qty: 3, amount: 9 }, b] })
        await act(async () => answers[0].reject(new Error('refused')))
        h.rerender({ lines: [a, b] })
        h.rerender({ lines: [a, b, c] })
        await settle(10 * DELAY)
        expect(plans).toHaveLength(1)
        setQty(1, 4)
        await settle()
        expect(plans[1].update).toEqual({
            a: { qty: 3, amount: 9 },
            b: { qty: 4, amount: 24 },
        })
    })

    it('the unmount sends what a refused save left', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { h, answers, plans, setQty } = startAuto()
        setQty(0, 3)
        await settle()
        await act(async () => answers[0].reject(new Error('refused')))
        h.unmount()
        await settle(0)
        expect(plans).toHaveLength(2)
    })
})
