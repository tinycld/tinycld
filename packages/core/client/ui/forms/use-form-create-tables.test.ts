// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import {
    gizmos,
    orderDefinition,
    orderFormHost,
    partsDefinition,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { describe, expect, it } from 'vitest'
import { useCreateFromChoices } from './use-form-create'
import { useFormState } from './use-form-state'

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }

const ctx = { today: '2026-01-10', userId: 'me' }

const useOrderCreate = () => useCreateFromChoices(orders, orderFormHost, undefined, ctx)

describe('useFormCreate with tables', () => {
    it('seeds every table with no rows, so totals start at 0', () => {
        const { result } = renderHook(useOrderCreate)
        expect(result.current.form.getValues('lines')).toEqual([])
    })

    it('submits rows with computed cells filled and cleared numbers as null', async () => {
        const { result } = renderHook(useOrderCreate)
        act(() => {
            result.current.form.setValue('name', 'N')
            result.current.form.setValue('lines', [
                { id: 'r1', item: 'gear', qty: 2, rate: 1.25 },
                { id: 'r2', item: 'cog', qty: '', rate: 3 },
            ])
        })
        let split: Awaited<ReturnType<typeof result.current.submit>> | undefined
        await act(async () => {
            split = await result.current.submit()
        })
        expect(split?.tables.lines).toEqual([
            { id: 'r1', item: 'gear', qty: 2, rate: 1.25, amount: 2.5 },
            { id: 'r2', item: 'cog', qty: null, rate: 3, amount: 0 },
        ])
        // `subtotal` is a computed built-in column, which only the server writes
        expect(split?.columns).toEqual({ name: 'N' })
    })

    it('refuses a row whose required cell is empty and names the column', async () => {
        const { result } = renderHook(useOrderCreate)
        act(() => {
            result.current.form.setValue('name', 'N')
            result.current.form.setValue('lines', [{ id: 'r1', item: null, qty: 1, rate: 1 }])
        })
        let split: Awaited<ReturnType<typeof result.current.submit>> | undefined
        await act(async () => {
            split = await result.current.submit()
        })
        expect(split).toBeNull()
        expect(result.current.form.getFieldState('lines.0.item').error?.message).toBe(
            'Item is required'
        )
    })

    it('sends no rows of a hidden table with a wrong number, and its total and the rules read none', async () => {
        const definition = definitionSchema.parse({
            ...orderDefinition,
            fields: [
                ...orderDefinition.fields,
                { key: 'why', kind: 'text', page: 'main', label: 'Why', required: true },
                {
                    key: 'count',
                    kind: 'computed',
                    page: 'main',
                    label: 'Count',
                    expression: { count: [{ var: 'lines' }] },
                },
            ],
            rules: [
                {
                    key: 'r',
                    when: [{ field: 'name', op: 'eq', value: 'Hide' }],
                    actions: [{ action: 'hide', field: 'lines' }],
                },
                {
                    key: 'r2',
                    when: [{ field: 'count', op: 'eq', value: 0 }],
                    actions: [{ action: 'hide', field: 'why' }],
                },
            ],
        })
        const form = { id: 'o2', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const { result } = renderHook(() =>
            useCreateFromChoices(choices, orderFormHost, undefined, ctx)
        )
        act(() => {
            result.current.form.setValue('name', 'Hide')
            result.current.form.setValue('lines', [
                { id: 'r1', item: 'gear', qty: 2, rate: 3 },
                { id: 'r2', item: 'cog', qty: '12 kg', rate: 3 },
            ])
        })
        let split: Awaited<ReturnType<typeof result.current.submit>> | undefined
        const submit = () =>
            act(async () => {
                split = await result.current.submit()
            })
        await submit()
        expect(split?.tables.lines).toEqual([])
        expect(split?.fields.count).toBe(0)
        // The screen says the same
        const screen = renderHook(() =>
            useFormState(definition, orderFormHost, result.current.form, ctx, true)
        ).result.current
        expect(screen.computed.count).toBe(0)
        expect(screen.state.fields.why.visible).toBe(false)

        act(() => result.current.form.setValue('lines.1.qty' as string, 1))
        act(() => result.current.form.setValue('why', 'x'))
        await submit()
        expect(split?.tables.lines).toEqual([
            { id: 'r1', item: 'gear', qty: 2, rate: 3, amount: 6 },
            { id: 'r2', item: 'cog', qty: 1, rate: 3, amount: 3 },
        ])
        expect(split?.fields.count).toBe(2)
    })
})

describe('useFormCreate switching forms with a custom table', () => {
    const narrow = definitionSchema.parse({
        ...partsDefinition,
        fields: partsDefinition.fields.map(f =>
            f.key === 'parts'
                ? {
                      ...f,
                      columns: [
                          { key: 'label', kind: 'text', label: 'Label' },
                          { key: 'qty', kind: 'number', label: 'Qty' },
                      ],
                  }
                : f
        ),
    })

    it('completes carried rows against the new form columns, so an added column is null', () => {
        const forms = [
            { id: 'narrow', definition: narrow },
            { id: 'wide', definition: partsDefinition },
        ]
        const choices = { forms, defaultForm: forms[0], isReady: true }
        const { result } = renderHook(() => useCreateFromChoices(choices, gizmos, undefined, ctx))
        act(() => {
            result.current.form.setValue('parts', [
                { id: 'a', label: 'A', qty: 1 },
                { id: 'b', label: 'B', qty: 2 },
            ])
        })
        act(() => result.current.switchForm('wide'))
        expect(result.current.form.getValues('parts')).toEqual([
            { id: 'a', label: 'A', qty: 1, done: null, due: null, size: null },
            { id: 'b', label: 'B', qty: 2, done: null, due: null, size: null },
        ])
    })
})
