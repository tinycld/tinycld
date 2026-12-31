// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { asFormHost, gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { lostChangeText } from '@tinycld/core/shared/internal/lib/forms/messages'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { HostSchemas } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { FormChoices } from './form-choices'
import { useCreateFromChoices } from './use-form-create'
import { useFormState } from './use-form-state'

const plain = { id: 'f1', definition: defaultDefinitionFor(widgetHost) }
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
        ],
        defaults: { severity: 'low', due: { addDays: [{ today: [] }, 21] } },
    }),
}

const loaded: FormChoices = { forms: [plain, bug], defaultForm: plain, isReady: true }
const loading: FormChoices = { forms: [], defaultForm: undefined, isReady: false }

const ctx = { today: '2026-01-10', userId: 'me' }

function renderCreate(
    formId: string | undefined,
    initial?: FormValues,
    host: FormHost = gizmos,
    choices: FormChoices = loaded,
    schemas?: HostSchemas
) {
    return renderHook(
        (now: FormChoices) => useCreateFromChoices(now, host, formId, ctx, initial, schemas),
        { initialProps: choices }
    )
}

describe('useFormCreate', () => {
    it('seeds defaults for the chosen form and splits on submit', async () => {
        const { result } = renderCreate('f2')
        expect(result.current.form.getValues('severity')).toBe('low')
        expect(result.current.form.getValues('due')).toBe('2026-01-31')
        act(() => result.current.form.setValue('name', 'W'))
        const split = await result.current.submit()
        expect(split).toEqual({
            columns: { name: 'W', due: '2026-01-31' },
            fields: { severity: 'low' },
            rows: {},
            tables: {},
        })
    })
    it('does not send the text of a number field that a rule hides', async () => {
        const count = { key: 'count', kind: 'number', page: 'main', label: 'Count' }
        const rule = {
            key: 'r',
            when: [{ field: 'name', op: 'eq', value: 'Hide' }],
            actions: [{ action: 'hide', field: 'count' }],
        }
        const definition = definitionSchema.parse({
            ...plain.definition,
            fields: [...plain.definition.fields, count],
            rules: [rule],
        })
        const form = { id: 'f3', definition }
        const { result } = renderCreate('f3', { name: 'Show', count: '1.2,5' }, gizmos, {
            forms: [form],
            defaultForm: form,
            isReady: true,
        })
        expect(await result.current.submit()).toBeNull()
        act(() => result.current.form.setValue('name', 'Hide'))
        expect(await result.current.submit()).toMatchObject({
            columns: { name: 'Hide' },
            fields: {},
        })
    })
    it('a wrong number that a rule hides is empty for the rules too, as for the server', async () => {
        const on = { page: 'main' }
        const hides = (key: string, condition: object, field: string) => ({
            key,
            when: [condition],
            actions: [{ action: 'hide', field }],
        })
        const definition = definitionSchema.parse({
            ...plain.definition,
            fields: [
                ...plain.definition.fields,
                { ...on, key: 'count', kind: 'number', label: 'Count', max: 10 },
                { ...on, key: 'why', kind: 'text', label: 'Why', required: true },
            ],
            rules: [
                hides('r1', { field: 'name', op: 'eq', value: 'Hide' }, 'count'),
                hides('r2', { field: 'count', op: 'gte', value: 5 }, 'why'),
            ],
        })
        const form = { id: 'f3', definition }
        const { result } = renderHook(() => {
            const choices = { forms: [form], defaultForm: form, isReady: true }
            const create = useCreateFromChoices(choices, gizmos, 'f3', ctx, { name: 'N' })
            const state = useFormState(definition, gizmos, create.form, ctx, true)
            return { create, state }
        })
        const set = (key: string, value: unknown) =>
            act(() => result.current.create.form.setValue(key, value))
        const isShown = (key: string) => result.current.state.state.fields[key].visible
        set('count', 20)
        expect(isShown('why')).toBe(false)
        set('name', 'Hide')
        expect(isShown('why')).toBe(true)
        expect(await result.current.create.submit()).toBeNull()
        expect(result.current.create.form.getFieldState('why').error?.message).toBe(
            'Why is required'
        )
        set('why', 'text')
        const sent = await result.current.create.submit()
        expect(sent?.fields).toEqual({ why: 'text' })
        // The number stays in the form: it shows again with the text of the user
        expect(result.current.create.form.getValues('count')).toBe(20)
        const checked = await checkHostRecord({
            host: widgetHost,
            definition,
            siblings: async () => [],
            record: { ...sent?.columns, fields: sent?.fields },
            old: null,
            client: { oldForm: null },
        })
        expect(checked.errors).toEqual({})
    })
    it('leaves out a choice that a rule hides and whose options do not have the value', async () => {
        const options = ['x', 'y'].map(value => ({ value, label: value }))
        const size = { key: 'size', kind: 'select', page: 'main', label: 'Size', options }
        const when = [{ field: 'name', op: 'eq', value: 'Small' }]
        const definition = definitionSchema.parse({
            ...plain.definition,
            fields: [...plain.definition.fields, size],
            rules: [
                {
                    key: 'r1',
                    when,
                    actions: [
                        { action: 'set_options', field: 'size', options: [options[0]] },
                        { action: 'hide', field: 'size' },
                    ],
                },
            ],
        })
        const form = { id: 'f4', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const { result } = renderCreate('f4', { name: 'Small', size: 'y' }, gizmos, choices)
        const sent = await result.current.submit()
        const checked = await checkHostRecord({
            host: widgetHost,
            definition,
            siblings: async () => [],
            record: { ...sent?.columns, fields: sent?.fields },
            old: null,
            client: { oldForm: null },
        })
        expect(checked.errors).toEqual({})
        expect(sent?.fields).toEqual({})
    })
    it('leaves out a hidden choice that the options of the moment do not have', async () => {
        const options = ['x', 'y'].map(value => ({ value, label: value }))
        const size = { key: 'size', kind: 'select', page: 'main', label: 'Size', options }
        const definition = definitionSchema.parse({
            ...plain.definition,
            fields: [...plain.definition.fields, { ...size, hidden: true }],
            rules: [
                {
                    key: 'r1',
                    when: [{ field: 'name', op: 'eq', value: 'Small' }],
                    actions: [{ action: 'set_options', field: 'size', options: [options[0]] }],
                },
            ],
            defaults: { size: 'y' },
        })
        const form = { id: 'f3', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const { result } = renderCreate('f3', { name: 'Big' }, gizmos, choices)
        expect((await result.current.submit())?.fields).toEqual({ size: 'y' })
        act(() => result.current.form.setValue('name', 'Small'))
        expect((await result.current.submit())?.fields).toEqual({})
    })
    it('leaves out a hidden choice whose own value takes it out of its options', async () => {
        const options = ['x', 'y'].map(value => ({ value, label: value }))
        const size = { key: 'size', kind: 'select', page: 'main', label: 'Size', options }
        const definition = definitionSchema.parse({
            ...plain.definition,
            fields: [...plain.definition.fields, { ...size, hidden: true }],
            rules: [
                {
                    key: 'r1',
                    when: [{ field: 'size', op: 'is', value: 'x' }],
                    actions: [{ action: 'set_options', field: 'size', options: [options[1]] }],
                },
            ],
        })
        const form = { id: 'f3', definition }
        const choices = { forms: [form], defaultForm: form, isReady: true }
        const { result } = renderCreate('f3', { name: 'N', size: 'x' }, gizmos, choices)
        expect((await result.current.submit())?.fields).toEqual({})
    })
    it('returns null and sets errors when required fields are empty', async () => {
        const { result } = renderCreate('f2')
        const split = await result.current.submit()
        expect(split).toBeNull()
        expect(result.current.form.getFieldState('name').error).toBeTruthy()
    })
    it('switchForm keeps shared keys and re-applies defaults for the rest', () => {
        const { result } = renderCreate('f1')
        act(() => result.current.form.setValue('name', 'Keep me'))
        act(() => result.current.switchForm('f2'))
        expect(result.current.formId).toBe('f2')
        expect(result.current.form.getValues('name')).toBe('Keep me')
        expect(result.current.form.getValues('severity')).toBe('low')
    })
    it('seeds defaults when the forms resolve after first render', () => {
        const { result, rerender } = renderCreate('f2', undefined, gizmos, loading)
        expect(result.current.form.getValues('severity')).toBeUndefined()
        rerender(loaded)
        expect(result.current.form.getValues('severity')).toBe('low')
    })
    it('lays initial values over the defaults, once, and keeps them across a form switch', async () => {
        const { result } = renderCreate(undefined, { name: 'Typed first' })
        await waitFor(() => expect(result.current.isReady).toBe(true))
        expect(result.current.form.getValues('name')).toBe('Typed first')
        act(() => result.current.switchForm(bug.id))
        expect(result.current.form.getValues('name')).toBe('Typed first')
    })
})

/** `bug` with a file field, which only it has. */
const withFile = {
    id: 'f5',
    definition: definitionSchema.parse({
        ...bug.definition,
        fields: [
            ...bug.definition.fields,
            { key: 'shot', kind: 'file', page: 'main', label: 'Shot' },
        ],
    }),
}
const lostNotices: ErrorNotice[] = []

describe('useFormCreate, a change of the form drops nothing with no message', () => {
    let stop = () => {}
    beforeEach(() => {
        lostNotices.length = 0
        stop = onErrorNotice(notice => lostNotices.push(notice))
    })
    afterEach(() => stop())

    const two = { forms: [plain, withFile], defaultForm: plain, isReady: true }

    it('gives the values back at the return to their form, also a picked file', () => {
        const { result } = renderCreate('f5', undefined, gizmos, two)
        act(() => result.current.form.setValue('shot', 'local-1'))
        act(() => result.current.switchForm('f1'))
        act(() => result.current.switchForm('f5'))
        expect(result.current.form.getValues('shot')).toBe('local-1')
        expect(lostNotices).toEqual([])
    })

    it('names at the submit what the chosen form does not store', async () => {
        const { result } = renderCreate('f5', { name: 'N' }, gizmos, two)
        act(() => result.current.form.setValue('shot', 'local-1'))
        act(() => result.current.switchForm('f1'))
        await act(async () => {
            await result.current.submit()
        })
        expect(lostNotices.map(n => n.body)).toEqual([lostChangeText('Shot')])
    })

    it('keeps the typed text when another form becomes the default', () => {
        const { result, rerender } = renderCreate(undefined, undefined, gizmos, loading)
        rerender(two)
        act(() => result.current.form.setValue('name', 'typed'))
        rerender({ ...two, defaultForm: withFile })
        expect(result.current.formId).toBe('f1')
        expect(result.current.form.getValues('name')).toBe('typed')
    })

    it('says so when the selected form is gone at the submit', async () => {
        const { result, rerender } = renderCreate('f5', { name: 'N' }, gizmos, two)
        rerender({ ...two, forms: [plain] })
        let split: unknown
        await act(async () => {
            split = await result.current.submit()
        })
        expect(split).toBeNull()
        expect(result.current.form.getFieldState('root').error?.message).toBe(
            'This form is no longer available. Select another form.'
        )
    })
})

const noInput = ['user', 'richtext', 'markdown', 'file'] as const
const withNoInput = {
    id: 'f3',
    definition: definitionSchema.parse({
        ...defaultDefinitionFor(widgetHost),
        fields: [
            ...defaultDefinitionFor(widgetHost).fields,
            ...noInput.map(kind => ({ key: `a_${kind}`, kind, page: 'main', label: kind })),
        ],
        defaults: { a_user: 'u1', a_richtext: '<p>x</p>', a_markdown: '# x' },
    }),
}

describe('useFormCreate, a kind whose input is not available yet', () => {
    it('submits its default and its starting value', async () => {
        const choices = { forms: [withNoInput], defaultForm: withNoInput, isReady: true }
        const { result } = renderCreate(undefined, { a_file: 'x.pdf' }, gizmos, choices)
        await waitFor(() => expect(result.current.isReady).toBe(true))
        act(() => result.current.form.setValue('name', 'W'))
        const split = await result.current.submit()
        expect(split?.fields).toEqual({
            a_user: 'u1',
            a_richtext: '<p>x</p>',
            a_markdown: '# x',
            a_file: 'x.pdf',
        })
    })
})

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
const gadgetChoices: FormChoices = { forms: [gadgetForm], defaultForm: gadgetForm, isReady: true }
const schemas: HostSchemas = { AmountField: z.number().min(0, 'Use 0 or more') }

describe('useFormCreate, host component schemas', () => {
    async function submitWith(amount: number) {
        const { result } = renderCreate(undefined, { amount }, gadget, gadgetChoices, schemas)
        await waitFor(() => expect(result.current.isReady).toBe(true))
        act(() => result.current.form.setValue('title', 'T'))
        let split: Awaited<ReturnType<typeof result.current.submit>> | undefined
        await act(async () => {
            split = await result.current.submit()
        })
        return { split, form: result.current.form }
    }
    it('refuses the submit with the message of the component schema', async () => {
        const refused = await submitWith(-1)
        expect(refused.split).toBeNull()
        expect(refused.form.getFieldState('amount').error?.message).toBe('Use 0 or more')
        const accepted = await submitWith(2)
        expect(accepted.split?.columns.amount).toBe(2)
    })
})
