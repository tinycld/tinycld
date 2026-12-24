// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { useForm } from '@tinycld/core/client/ui/form'
import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { asFormHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { outgoingValues } from '@tinycld/core/shared/internal/lib/web-forms/sent-values'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { applyDefaults, type FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { describe, expect, it } from 'vitest'
import { useFormState } from './use-form-state'

// A public page sends nothing that a rule hides, so the server reads such a field as empty. The rules of the page must
// read the same: else the server asks for a field that the visitor cannot see.

const host = asFormHost(hostDefSchema.parse(CORE_FORM_HOSTS[0]))
const ctx = { today: '2026-12-24', userId: '' }

const field = (key: string, kind = 'text', more: object = {}) => ({
    key,
    kind,
    label: key.toUpperCase(),
    page: 'main',
    ...more,
})
const NEEDED = { required: true }
const when = (field: string, op: string, value?: unknown) => ({
    field,
    op,
    ...(value === undefined ? {} : { value }),
})
const hide = (key: string) => ({ action: 'hide', field: key })
const isOn = when('t', 'is_true')

interface Rule {
    when: object[]
    actions: object[]
}
const rule = (conditions: object | object[], ...actions: object[]): Rule => ({
    when: [conditions].flat(),
    actions,
})

function open(fields: object[], rules: Rule[], more: object = {}) {
    const def = definitionSchema.parse({
        version: 1,
        pages: [{ key: 'main', title: 'Main' }],
        fields,
        rules: rules.map((r, i) => ({ key: `r${i}`, ...r })),
        ...more,
    })
    const { result } = renderHook(() => {
        const form = useForm<FormValues>({ defaultValues: applyDefaults(def, ctx) })
        const args = [true, undefined, undefined, false, true] as const
        return { form, ...useFormState(def, host, form, ctx, ...args) }
    })
    /** What the page says, and what the server says about what the page sends. */
    const send = async () => {
        const answers = outgoingValues(def, host, result.current.form.getValues(), ctx)
        const parsed = result.current.schema.safeParse(answers)
        const checked = await checkHostRecord({
            host,
            definition: def,
            siblings: async () => [],
            record: { answers },
            old: null,
            client: { oldForm: null },
        })
        const page = parsed.success ? [] : parsed.error.issues.map(i => i.path.join('.'))
        const server = Object.keys(checked.errors).map(path => path.replace('answers.', ''))
        return { page, server, stored: checked.record.answers }
    }
    return {
        set: (key: string, value: unknown) => act(() => result.current.form.setValue(key, value)),
        isShown: (key: string) => result.current.state.fields[key].visible,
        isRequired: (key: string) => result.current.state.fields[key].required,
        optionsOf: (key: string) => result.current.state.fields[key].options,
        computed: (key: string) => result.current.computed[key],
        valueOf: (key: string) => result.current.form.getValues(key) ?? null,
        send,
    }
}

const REFUSED = { page: ['c'], server: ['c'] }
const TAKEN = { page: [], server: [] }

describe('a value that a rule hides is empty for the rules of a public page', () => {
    it('shows a field that only the hidden value hid', async () => {
        const chain = [rule(isOn, hide('b')), rule(when('b', 'eq', 'x'), hide('c'))]
        const form = open([field('t', 'toggle'), field('b'), field('c', 'text', NEEDED)], chain)
        form.set('b', 'x')
        expect(form.isShown('c')).toBe(false)
        form.set('t', true)
        expect(form.isShown('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('c', 'text')
        expect(await form.send()).toMatchObject({ ...TAKEN, stored: { t: true, c: 'text' } })
    })

    it('reads a total without a hidden number', async () => {
        const total = { expression: { mul: [{ var: 'n' }, 2] } }
        const form = open(
            [
                field('t', 'toggle'),
                field('n', 'number'),
                field('total', 'computed', total),
                field('c', 'text', NEEDED),
            ],
            [rule(isOn, hide('n')), rule(when('total', 'gte', 5), hide('c'))]
        )
        form.set('n', 9)
        expect(form.isShown('c')).toBe(false)
        form.set('t', true)
        expect(form.computed('total')).toBe(0)
        expect(form.isShown('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
    })

    it('reads the fields of a hidden page as empty', async () => {
        const pages = ['main', 'two'].map(key => ({ key, title: key }))
        const form = open(
            [field('t', 'toggle'), field('b', 'text', { page: 'two' }), field('c', 'text', NEEDED)],
            [rule(isOn, { action: 'hide', page: 'two' }), rule(when('b', 'eq', 'x'), hide('c'))],
            { pages }
        )
        form.set('b', 'x')
        form.set('t', true)
        expect(form.isShown('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('t', false)
        expect(form.valueOf('b')).toBe('x')
        expect(form.isShown('c')).toBe(false)
    })

    it('empties a field that hides itself, and keeps its text for a later act', async () => {
        const self = rule([when('c', 'eq', 'x'), when('t', 'is_false')], hide('c'))
        const form = open([field('t', 'toggle'), field('c', 'text', NEEDED)], [self])
        form.set('c', 'x')
        // Hidden, it is empty, and empty, it shows: the page and the server agree on that
        expect(form.isShown('c')).toBe(true)
        expect(form.valueOf('c')).toBe(null)
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('t', true)
        expect(form.valueOf('c')).toBe('x')
        expect(await form.send()).toMatchObject(TAKEN)
    })

    it('forgets a kept text when the visitor types another', () => {
        const self = rule([when('c', 'eq', 'x'), when('t', 'is_false')], hide('c'))
        const form = open([field('t', 'toggle'), field('c')], [self])
        form.set('c', 'x')
        expect(form.valueOf('c')).toBe(null)
        form.set('c', 'mine')
        form.set('t', true)
        expect(form.valueOf('c')).toBe('mine')
    })

    it('requires a field when a hidden one is empty', async () => {
        const needs = rule(when('b', 'is_empty'), { action: 'require', field: 'c' })
        const form = open(
            [field('t', 'toggle'), field('b'), field('c')],
            [rule(isOn, hide('b')), needs]
        )
        form.set('b', 'x')
        expect(form.isRequired('c')).toBe(false)
        form.set('t', true)
        expect(form.isRequired('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
    })

    it('does not change the options of a list for a hidden value', async () => {
        const options = [{ value: 'a', label: 'A' }]
        const given = [{ value: 'z', label: 'Z' }]
        const form = open(
            [field('t', 'toggle'), field('b'), field('c', 'select', { options })],
            [
                rule(isOn, hide('b')),
                rule(when('b', 'eq', 'x'), { action: 'set_options', field: 'c', options: given }),
            ]
        )
        form.set('b', 'x')
        expect(form.optionsOf('c')).toEqual(given)
        form.set('t', true)
        expect(form.optionsOf('c')).toBeUndefined()
        form.set('c', 'z')
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('c', 'a')
        expect(await form.send()).toMatchObject(TAKEN)
    })

    it('gives the text and the files back when the field shows again', () => {
        const hidden = rule(isOn, hide('b'), hide('files'))
        const files = field('files', 'file', { multiple: true })
        const form = open([field('t', 'toggle'), field('b'), files], [hidden])
        form.set('b', 'my text')
        form.set('files', ['local1'])
        form.set('t', true)
        expect([form.valueOf('b'), form.valueOf('files')]).toEqual([null, null])
        form.set('t', false)
        expect([form.valueOf('b'), form.valueOf('files')]).toEqual(['my text', ['local1']])
    })

    it('gives a text back in the same act when only a hidden value hid its field', () => {
        const both = rule([isOn, when('a', 'not_empty')], hide('c'))
        const form = open(
            [field('t', 'toggle'), field('a'), field('c')],
            [rule(isOn, hide('a')), both]
        )
        form.set('a', 'a text')
        form.set('c', 'my text')
        form.set('t', true)
        expect(form.isShown('a')).toBe(false)
        expect(form.isShown('c')).toBe(true)
        expect(form.valueOf('c')).toBe('my text')
    })

    it('reads a default in a hidden field as empty at the first load', async () => {
        const chain = [
            rule(when('t', 'is_false'), hide('b')),
            rule(when('b', 'eq', 'x'), hide('c')),
        ]
        const fields = [field('t', 'toggle'), field('b'), field('c', 'text', NEEDED)]
        const form = open(fields, chain, { defaults: { b: 'x' } })
        expect(form.isShown('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('t', true)
        expect(form.valueOf('b')).toBe('x')
        expect(form.isShown('c')).toBe(false)
    })

    it('shows the default of a field that only a hidden default hid at the first load', () => {
        const chain = [rule(isOn, hide('b')), rule(when('b', 'not_empty'), hide('c'))]
        const defaults = { t: true, b: 'x', c: 'of the owner' }
        const form = open([field('t', 'toggle'), field('b'), field('c')], chain, { defaults })
        expect(form.isShown('c')).toBe(true)
        expect(form.valueOf('c')).toBe('of the owner')
        expect(form.valueOf('b')).toBe(null)
    })

    it('keeps the value of the owner in a field with Hidden on', async () => {
        const fields = [field('t', 'toggle'), field('source', 'text', { hidden: true }), field('c')]
        const rules = [
            rule(isOn, hide('source')),
            rule(when('source', 'eq', 'ad'), { action: 'require', field: 'c' }),
        ]
        const form = open(fields, rules, { defaults: { source: 'ad' } })
        form.set('t', true)
        expect(form.valueOf('source')).toBe('ad')
        expect(await form.send()).toMatchObject(REFUSED)
    })

    it('sends no choice of the owner that the options of the moment do not have', async () => {
        const options = ['x', 'y'].map(value => ({ value, label: value }))
        const only = { action: 'set_options', field: 'size', options: [options[0]] }
        const form = open(
            [
                field('t', 'toggle'),
                field('shows', 'toggle'),
                field('size', 'select', { options, hidden: true }),
                field('c'),
            ],
            [
                rule(isOn, only),
                rule(when('shows', 'is_true'), { action: 'show', field: 'size' }),
                rule(when('size', 'is_empty'), { action: 'require', field: 'c' }),
            ],
            { defaults: { size: 'y' } }
        )
        expect(await form.send()).toMatchObject({ ...TAKEN, stored: { size: 'y' } })
        form.set('t', true)
        // The rules read it as empty too
        expect(form.isRequired('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
        form.set('c', 'text')
        expect(await form.send()).toMatchObject({ ...TAKEN, stored: { size: null } })
        // Shown, it is empty, as its value is no option
        form.set('shows', true)
        expect(form.valueOf('size')).toBe(null)
        form.set('t', false)
        expect(form.valueOf('size')).toBe('y')
    })

    it('reads a cleared number as the server does', async () => {
        const zero = rule(when('n', 'eq', 0), hide('c'))
        const form = open([field('n', 'number'), field('c', 'text', NEEDED)], [zero])
        form.set('n', '')
        expect(form.isShown('c')).toBe(true)
        expect(await form.send()).toMatchObject(REFUSED)
    })
})
