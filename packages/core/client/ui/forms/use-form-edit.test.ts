// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { asFormHost, gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import type { EvalContext } from '@tinycld/core/shared/lib/forms/logic'
import type { HostSchemas } from '@tinycld/core/shared/lib/forms/values'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { FormChoices } from './form-choices'
import { useEditFromChoices } from './use-form-edit'
import { useFormState } from './use-form-state'

const bug = {
    id: 'f2',
    definition: definitionSchema.parse({
        ...defaultDefinitionFor(widgetHost),
        fields: [
            ...defaultDefinitionFor(widgetHost).fields,
            {
                key: 'severity',
                kind: 'select',
                page: 'main',
                label: 'Severity',
                options: [{ value: 'low', label: 'Low' }],
            },
            { key: 'count', kind: 'number', page: 'main', label: 'Count', max: 10 },
        ],
    }),
}

const gadgetHostDef = hostDefSchema.parse({
    key: 'gizmos:gadget',
    label: 'Gadget',
    collection: 'gizmos/gadgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['title', 'amount', 'label'],
    builtin: [
        { key: 'title', label: 'Title', kind: 'text', storage: 'column', required: true },
        {
            key: 'amount',
            label: 'Amount',
            kind: 'custom',
            storage: 'column',
            component: 'AmountField',
        },
        { key: 'label', label: 'Label', kind: 'text', storage: 'column', component: 'AmountField' },
    ],
})
const gadget = asFormHost(gadgetHostDef)
const gadgetForm = { id: 'g-form', definition: defaultDefinitionFor(gadgetHostDef) }

const bugs: FormChoices = { forms: [bug], defaultForm: bug, isReady: true }
const loading: FormChoices = { forms: [], defaultForm: undefined, isReady: false }

const host = gizmos

/** The edit hook with the forms of the widget host. */
const useWidgetEdit = (
    host: FormHost,
    record: Record<string, unknown> & { id: string },
    context: EvalContext,
    choices: FormChoices = bugs
) => useEditFromChoices(choices, host, record, context)

const ctx = { today: '2026-01-10', userId: 'me' }
const record = {
    id: 'w1',
    name: 'N',
    due: null,
    notes: '',
    owner: '',
    form: 'f2',
    fields: { severity: 'low', count: 2 },
}

const strictRecord = { ...record, fields: { severity: 'low', count: 50 } }

describe('useFormEdit', () => {
    it('edits on the default form and reports the id when the named form is missing', () => {
        const { result } = renderHook(() =>
            useWidgetEdit(host, { ...record, form: 'missing' }, ctx)
        )
        expect(result.current.definition).toEqual(bug.definition)
        expect(result.current.fallback).toBe('missing')
    })
    it('reports no fallback while the forms are still loading', () => {
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx, loading))
        expect(result.current.fallback).toBeUndefined()
    })
    it('reports no fallback when the named form exists or none is named', () => {
        const named = renderHook(() => useWidgetEdit(host, record, ctx))
        const unnamed = renderHook(() => useWidgetEdit(host, { ...record, form: '' }, ctx))
        expect(named.result.current.fallback).toBeUndefined()
        expect(unnamed.result.current.fallback).toBeUndefined()
    })
    it('patch returns the dirty keys, split, over the stored json column', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx))
        act(() => result.current.form.setValue('count', 3, { shouldDirty: true }))
        const split = await result.current.patch()
        expect(split).toEqual({
            columns: {},
            fields: { severity: 'low', count: 3 },
            rows: {},
            tables: {},
            tableWrites: {},
            written: { count: 3 },
        })
    })
    it.each([
        ['1.2,5'],
        [11],
    ])('does not send the wrong number %j of a hidden field', async count => {
        const form = {
            id: 'f2',
            definition: definitionSchema.parse({
                ...bug.definition,
                rules: [
                    {
                        key: 'r',
                        when: [{ field: 'name', op: 'eq', value: 'Hide' }],
                        actions: [{ action: 'hide', field: 'count' }],
                    },
                ],
            }),
        }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx, choices))
        act(() => {
            result.current.form.setValue('count', count, { shouldDirty: true })
            result.current.form.setValue('name', 'Hide', { shouldDirty: true })
        })
        let split: Awaited<ReturnType<typeof result.current.patch>> = null
        await act(async () => {
            split = await result.current.patch()
        })
        expect(split).toMatchObject({ columns: { name: 'Hide' }, fields: {} })
        expect(split).toHaveProperty('written', { name: 'Hide' })

        // The rule shows it again, so the user gets its error
        act(() => result.current.form.setValue('name', 'Show', { shouldDirty: true }))
        await act(async () => {
            split = await result.current.patch()
        })
        expect(split).toBeNull()
        expect(result.current.form.getFieldState('count').error).toBeTruthy()
    })
    it('counts a total over a hidden wrong number with the stored number', async () => {
        const count = { key: 'count', kind: 'number', page: 'main', label: 'Count', hidden: true }
        const double = {
            key: 'double',
            kind: 'computed',
            page: 'main',
            label: 'Double',
            expression: { mul: [{ var: 'count' }, 2] },
        }
        const definition = definitionSchema.parse({
            ...defaultDefinitionFor(widgetHost),
            fields: [...defaultDefinitionFor(widgetHost).fields, count, double],
        })
        const form = { id: 'f2', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const stored = { ...record, fields: { count: 2, double: 4 } }
        const { result } = renderHook(() => useWidgetEdit(host, stored, ctx, choices))
        act(() => {
            result.current.form.setValue('count', '1.2,5', { shouldDirty: true })
            result.current.form.setValue('name', 'M', { shouldDirty: true })
        })
        const split = await result.current.patch()
        expect(split?.columns).toEqual({ name: 'M' })
        expect(split?.fields).toEqual({})
    })
    it('the rules read the stored number for a hidden wrong one, as the server does', async () => {
        const base = defaultDefinitionFor(widgetHost)
        const on = { page: 'main' }
        const hides = (key: string, condition: object, field: string) => ({
            key,
            when: [condition],
            actions: [{ action: 'hide', field }],
        })
        const definition = definitionSchema.parse({
            ...base,
            fields: [
                ...base.fields,
                { ...on, key: 'count', kind: 'number', label: 'Count', max: 10 },
                { ...on, key: 'why', kind: 'text', label: 'Why', required: true },
            ],
            rules: [
                hides('r1', { field: 'name', op: 'eq', value: 'Hide' }, 'count'),
                hides('r2', { field: 'count', op: 'gte', value: 5 }, 'why'),
            ],
        })
        const form = { id: 'f2', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const old = { ...record, fields: { count: 1, why: 'was' } }
        const { result } = renderHook(() => {
            const edit = useWidgetEdit(host, old, ctx, choices)
            const args = [true, undefined, undefined, true] as const
            return { edit, state: useFormState(definition, gizmos, edit.form, ctx, ...args).state }
        })
        const set = (key: string, value: unknown) =>
            act(() => result.current.edit.form.setValue(key, value, { shouldDirty: true }))
        const patch = async () => {
            let split: Awaited<ReturnType<typeof result.current.edit.patch>> = null
            await act(async () => {
                split = await result.current.edit.patch()
            })
            return split
        }
        set('why', '')
        set('count', 20)
        expect(result.current.state.fields.why.visible).toBe(false)
        set('name', 'Hide')
        expect(result.current.state.fields.why.visible).toBe(true)
        expect(await patch()).toBeNull()
        expect(result.current.edit.form.getFieldState('why').error?.message).toBe('Why is required')
        set('why', 'new')
        expect(await patch()).toMatchObject({
            columns: { name: 'Hide' },
            fields: { count: 1, why: 'new' },
        })
        // The form keeps what the user typed
        expect(result.current.edit.form.getValues('count')).toBe(20)
    })
    it('does not send a choice that a rule hides and whose options do not have the value', async () => {
        const options = ['x', 'y'].map(value => ({ value, label: value }))
        const size = { key: 'size', kind: 'select', page: 'main', label: 'Size', options }
        const base = defaultDefinitionFor(widgetHost)
        const definition = definitionSchema.parse({
            ...base,
            fields: [...base.fields, size],
            rules: [
                {
                    key: 'r1',
                    when: [{ field: 'name', op: 'eq', value: 'Small' }],
                    actions: [
                        { action: 'set_options', field: 'size', options: [options[0]] },
                        { action: 'hide', field: 'size' },
                    ],
                },
            ],
        })
        const form = { id: 'f2', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const old = { ...record, fields: { size: 'x' } }
        const { result } = renderHook(() => useWidgetEdit(host, old, ctx, choices))
        act(() => {
            result.current.form.setValue('size', 'y', { shouldDirty: true })
            result.current.form.setValue('name', 'Small', { shouldDirty: true })
        })
        let split: Awaited<ReturnType<typeof result.current.patch>> = null
        await act(async () => {
            split = await result.current.patch()
        })
        expect(split).toMatchObject({ columns: { name: 'Small' } })
        expect(split).toHaveProperty('fields', {})
    })
    it('keeps a key the form does not declare in the returned fields', async () => {
        const withOrphan = { ...record, fields: { severity: 'low', count: 2, legacy: 'kept' } }
        const { result } = renderHook(() => useWidgetEdit(host, withOrphan, ctx))
        act(() => result.current.form.setValue('count', 3, { shouldDirty: true }))
        const split = await result.current.patch()
        expect(split?.fields).toEqual({ severity: 'low', count: 3, legacy: 'kept' })
    })
    it('a second patch resends keys until the host marks them saved', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx))
        act(() => result.current.form.setValue('count', 3, { shouldDirty: true }))
        await act(async () => {
            await result.current.patch()
        })
        act(() => result.current.form.setValue('name', 'M', { shouldDirty: true }))
        let second: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            second = await result.current.patch()
        })
        expect(second?.fields).toEqual({ severity: 'low', count: 3 })
        expect(second?.columns).toEqual({ name: 'M' })
        act(() => result.current.markSaved(second?.written ?? {}))
        act(() => result.current.form.setValue('name', 'P', { shouldDirty: true }))
        let third: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            third = await result.current.patch()
        })
        expect(third).toEqual({
            columns: { name: 'P' },
            fields: {},
            rows: {},
            tables: {},
            tableWrites: {},
            written: { name: 'P' },
        })
    })
    it('does not validate untouched fields', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, strictRecord, ctx))
        act(() => result.current.form.setValue('name', 'N2', { shouldDirty: true }))
        let out: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            out = await result.current.patch()
        })
        expect(out).toEqual({
            columns: { name: 'N2' },
            fields: {},
            rows: {},
            tables: {},
            tableWrites: {},
            written: { name: 'N2' },
        })
    })
    it('returns null and sets the error when a dirty key is invalid', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, strictRecord, ctx))
        act(() => result.current.form.setValue('count', 99, { shouldDirty: true }))
        let out: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            out = await result.current.patch()
        })
        expect(out).toBeNull()
        expect(result.current.form.getFieldState('count').error).toBeDefined()
    })
    it('shows a remote change to a key the host marked saved', async () => {
        const { result, rerender } = renderHook(({ rec }) => useWidgetEdit(host, rec, ctx), {
            initialProps: { rec: record },
        })
        act(() => result.current.form.setValue('count', 3, { shouldDirty: true }))
        const split = await act(() => result.current.patch())
        act(() => result.current.markSaved(split?.written ?? {}))
        rerender({ rec: { ...record, fields: { severity: 'low', count: 5 } } })
        await waitFor(() => expect(result.current.form.getValues('count')).toBe(5))
    })
    it('keeps a key dirty when it changed after the written value was taken', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx))
        act(() => result.current.form.setValue('name', 'b', { shouldDirty: true }))
        let first: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            first = await result.current.patch()
        })
        act(() => result.current.form.setValue('name', 'c', { shouldDirty: true }))
        act(() => result.current.markSaved(first?.written ?? {}))
        expect(result.current.form.getFieldState('name').isDirty).toBe(true)
        let next: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            next = await result.current.patch()
        })
        expect(next?.columns).toEqual({ name: 'c' })
    })
    it('refuses a patch with the message of the component schema', async () => {
        const schemas: HostSchemas = { AmountField: z.number().min(0, 'Use 0 or more') }
        const gadgetRecord = { id: 'g1', amount: 2 }
        const choices = { forms: [gadgetForm], defaultForm: gadgetForm, isReady: true }
        const { result } = renderHook(() =>
            useEditFromChoices(choices, gadget, gadgetRecord, ctx, {}, {}, schemas)
        )
        act(() => result.current.form.setValue('amount', -1, { shouldDirty: true }))
        let refused: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            refused = await result.current.patch()
        })
        expect(refused).toBeNull()
        expect(result.current.form.getFieldState('amount').error?.message).toBe('Use 0 or more')
        act(() => result.current.form.setValue('amount', 3, { shouldDirty: true }))
        let accepted: Awaited<ReturnType<typeof result.current.patch>> | undefined
        await act(async () => {
            accepted = await result.current.patch()
        })
        expect(accepted?.columns).toEqual({ amount: 3 })
    })
    it('keeps a value of a kind whose input is not available yet', async () => {
        const kinds = ['user', 'richtext', 'markdown', 'file'] as const
        const later = {
            id: 'f3',
            definition: definitionSchema.parse({
                ...bug.definition,
                fields: [
                    ...bug.definition.fields,
                    ...kinds.map(kind => ({ key: `a_${kind}`, kind, page: 'main', label: kind })),
                ],
            }),
        }
        const kept = { a_user: 'u1', a_richtext: '<p>x</p>', a_markdown: '# x', a_file: 'x.pdf' }
        const stored = { ...record, form: 'f3', fields: { ...record.fields, ...kept } }
        const choices = { forms: [later], defaultForm: later, isReady: true }
        const { result } = renderHook(() => useWidgetEdit(host, stored, ctx, choices))
        act(() => result.current.form.setValue('count', 3, { shouldDirty: true }))
        const split = await result.current.patch()
        expect(split?.fields).toEqual({ severity: 'low', count: 3, ...kept })
    })
    it('patch returns empty buckets when nothing changed', async () => {
        const { result } = renderHook(() => useWidgetEdit(host, record, ctx))
        const split = await result.current.patch()
        expect(split).toEqual({
            columns: {},
            fields: {},
            rows: {},
            tables: {},
            written: {},
            tableWrites: {},
        })
    })
})
