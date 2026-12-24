// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import type { EvalContext } from '@tinycld/core/shared/lib/forms/logic'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { describe, expect, it } from 'vitest'
import { useEditFromChoices } from './use-form-edit'

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }

/** The edit hook with the one form of the order host. */
const useOrderEdit = (
    host: FormHost,
    record: Record<string, unknown> & { id: string },
    context: EvalContext,
    rows: Record<string, never> = {},
    { lines }: { lines?: TableRow[] } = {}
) => useEditFromChoices(orders, host, record, context, rows, orderTables(lines))

const ctx = { today: '2026-01-10', userId: 'me' }
const record = { id: 'w1', name: 'N', subtotal: 12, form: 'o1', fields: {} }
const a = { id: 'a', item: 'gear', qty: 2, rate: 3, amount: 6 }
const b = { id: 'b', item: 'cog', qty: 1, rate: 6, amount: 6 }
const tables = { lines: [a, b] }

/** A cell's path as TableField builds it: a plain string, so react-hook-form types its value as unknown. */
const qtyOf = (index: number): string => `lines.${index}.qty`

describe('useFormEdit with a host table', () => {
    it('patch sends the edited row with its amount, the new subtotal and an update plan', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, tables))
        act(() => result.current.form.setValue(qtyOf(0), 3, { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        const edited = { ...a, qty: 3, amount: 9 }
        expect(patch?.tables.lines).toEqual([edited, b])
        // `subtotal` is a computed built-in column: only the server writes it
        expect(patch?.columns).toEqual({})
        expect(patch?.tableWrites.lines).toEqual({
            insert: [],
            update: [{ id: 'a', cells: { qty: 3, amount: 9 }, before: { row: a, position: 0 } }],
            remove: [],
        })
        expect(patch?.written).toEqual({ lines: [{ ...a, qty: 3 }, b] })
    })

    it('a move and a removal plan new positions and the removed id', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, tables))
        act(() => result.current.form.setValue('lines', [b], { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        expect(patch?.tableWrites.lines).toEqual({
            insert: [],
            update: [{ id: 'b', cells: {}, position: 0, before: { row: b, position: 1 } }],
            remove: ['a'],
        })
        expect(patch?.columns).toEqual({})
    })

    it('rows not loaded: an edit leaves the stored subtotal alone', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx))
        expect(result.current.form.getValues('lines')).toBeUndefined()
        act(() => result.current.form.setValue('name', 'M', { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        expect(patch?.columns).toEqual({ name: 'M' })
        expect(patch?.tables).toEqual({})
        expect(patch?.tableWrites).toEqual({})
    })

    it('a stored row without its computed amount is not rewritten when another row changes', async () => {
        const stored = {
            lines: [
                { id: 'a', item: 'gear', qty: 2, rate: 3 },
                { id: 'b', item: 'cog', qty: 1, rate: 6 },
            ],
        }
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, stored))
        act(() => result.current.form.setValue(qtyOf(1), 2, { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        expect(patch?.tableWrites.lines).toEqual({
            insert: [],
            update: [
                {
                    id: 'b',
                    cells: { qty: 2, amount: 12 },
                    before: { row: stored.lines[1], position: 1 },
                },
            ],
            remove: [],
        })
    })

    it('a cleared number cell is null in tables while written keeps the raw empty string', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, tables))
        act(() => result.current.form.setValue(qtyOf(0), '', { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        expect(patch?.tables.lines?.[0].qty).toBeNull()
        expect(patch?.written.lines).toEqual([{ ...a, qty: '' }, b])
    })

    // No table column has a kind without an input, but a stored row can hold a cell that no column shows
    it('a written row keeps a cell that no input of the table shows', async () => {
        const stored = { lines: [{ ...a, scan: 'x.pdf' }, b] }
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, stored))
        act(() => result.current.form.setValue(qtyOf(0), 3, { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        expect(patch?.tables.lines?.[0].scan).toBe('x.pdf')
        expect(patch?.tableWrites.lines?.update[0].before.row.scan).toBe('x.pdf')
    })

    it('markSaved leaves a saved table clean', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, tables))
        act(() => result.current.form.setValue(qtyOf(1), 4, { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        act(() => {
            if (patch) result.current.markSaved(patch.written)
        })
        expect(result.current.form.getFieldState('lines').isDirty).toBe(false)
    })

    it('a table is clean when the live row has the same values in another key order', () => {
        const { result, rerender } = renderHook(
            live => useOrderEdit(orderFormHost, record, ctx, {}, live),
            { initialProps: tables as { lines: TableRow[] } }
        )
        // A row TableField adds puts id first; the live rows the host passes back put id last.
        const added = { id: 'r1', item: 'gear', qty: 2, rate: 3, amount: 6 }
        const live = { item: 'gear', qty: 2, rate: 3, amount: 6, id: 'r1' }
        act(() => result.current.form.setValue('lines', [a, b, added], { shouldDirty: true }))
        expect(result.current.form.getFieldState('lines').isDirty).toBe(true)
        rerender({ lines: [a, b, live] })
        expect(result.current.form.getFieldState('lines').isDirty).toBe(false)
    })

    it('a cell that the user changes during the write stays dirty', async () => {
        const { result } = renderHook(() => useOrderEdit(orderFormHost, record, ctx, {}, tables))
        act(() => result.current.form.setValue(qtyOf(0), 3, { shouldDirty: true }))
        let patch: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            patch = await result.current.patch()
        })
        act(() => result.current.form.setValue(qtyOf(0), 4, { shouldDirty: true }))
        act(() => {
            if (patch) result.current.markSaved(patch.written)
        })
        expect(patch?.written).toEqual({ lines: [{ ...a, qty: 3 }, b] })
        expect(result.current.form.getFieldState('lines').isDirty).toBe(true)
    })
})

describe('useFormEdit with a table that a rule hides', () => {
    const hideRule = {
        key: 'r',
        when: [{ field: 'name', op: 'neq', value: 'Show' }],
        actions: [{ action: 'hide', field: 'lines' }],
    }
    const definition = definitionSchema.parse({ ...orderDefinition, rules: [hideRule] })
    const form = { id: 'o1', definition }
    const choices = { forms: [form], defaultForm: form, isReady: true }
    const c = { id: 'c', item: 'nut', qty: 5, rate: 1, amount: 5 }

    /** The hook with `lines` typed, a save as a host does it, and the rows that another client changes. */
    function edit(lines: TableRow[]) {
        const initialProps: { lines: TableRow[] } = tables
        const { result, rerender } = renderHook(
            ({ lines: live }) =>
                useEditFromChoices(choices, orderFormHost, record, ctx, {}, orderTables(live)),
            { initialProps }
        )
        const type = (key: string, value: unknown) =>
            act(() => result.current.form.setValue(key, value, { shouldDirty: true }))
        type('lines', lines)
        const save = async () => {
            const sent = await act(() => result.current.patch())
            act(() => {
                if (sent) result.current.markSaved(sent.written)
            })
            return sent
        }
        const errorOf = (key: string) => result.current.form.getFieldState(key).error?.message
        /** As the server refuses the rows. */
        const refuse = () =>
            act(() =>
                result.current.form.setError('lines', { type: 'server', message: 'Lines: refused' })
            )
        const remote = (rows: TableRow[]) => rerender({ lines: rows })
        return { type, save, errorOf, refuse, remote }
    }

    it('its rows are sent as typed', async () => {
        const { save } = edit([{ ...a, qty: 3 }, c])
        expect((await save())?.tableWrites.lines).toEqual({
            insert: [{ row: c, position: 1 }],
            update: [{ id: 'a', cells: { qty: 3, amount: 9 }, before: { row: a, position: 0 } }],
            remove: ['b'],
        })
    })

    it('is not sent while a cell is wrong, and stays an edit', async () => {
        const { type, save, errorOf, remote } = edit([{ ...a, qty: '12 kg' }, b])
        type('name', 'M')
        const sent = await save()
        expect(sent).toMatchObject({ columns: { name: 'M' }, tables: {}, tableWrites: {} })
        expect(sent?.written).toEqual({ name: 'M' })
        remote([a, { ...b, qty: 7, amount: 42 }, c])
        type('name', 'L')
        expect(await save()).toMatchObject({ columns: { name: 'L' }, tables: {} })

        // The rule shows the table again, so its cell has the error
        type('name', 'Show')
        expect(await save()).toBeNull()
        expect(errorOf('lines.0.qty')).toBe('Enter a number')
    })

    it('the error of the table goes away when the user changes a cell', async () => {
        const { type, save, errorOf, refuse } = edit([{ ...a, qty: 5 }, b])
        refuse()
        type('name', 'Show')
        expect(errorOf('lines')).toBe('Lines: refused')
        await act(async () => type(qtyOf(0), 2))
        expect(errorOf('lines')).toBeUndefined()
        expect((await save())?.columns).toEqual({ name: 'Show' })
        expect(errorOf('lines')).toBeUndefined()
    })

    it('the error of the table goes away when the user removes a row', async () => {
        const { type, errorOf, refuse } = edit([a, b, c])
        refuse()
        type('name', 'Show')
        await act(async () => type('lines', [a, b]))
        expect(errorOf('lines')).toBeUndefined()
    })

    it('a change of one wrong cell keeps the error of the other', async () => {
        const { type, save, errorOf } = edit([
            { ...a, qty: 'x' },
            { ...b, qty: 'y' },
        ])
        type('name', 'Show')
        expect(await save()).toBeNull()
        await act(async () => type(qtyOf(0), 3))
        expect(errorOf(qtyOf(1))).toBe('Enter a number')
    })

    it('two saves before the new rows arrive insert a row one time', async () => {
        const { type, save } = edit([a, b, c])
        expect((await save())?.tableWrites.lines.insert).toEqual([{ row: c, position: 2 }])
        type('name', 'M')
        const second = await save()
        expect(second?.columns).toEqual({ name: 'M' })
        expect(second?.tableWrites).toEqual({})
    })

    it('two saves with a wrong number beside a new row insert nothing', async () => {
        const { type, save } = edit([{ ...a, qty: '12 kg' }, b, c])
        expect((await save())?.tableWrites).toEqual({})
        type('name', 'M')
        expect((await save())?.tableWrites).toEqual({})
    })
})
