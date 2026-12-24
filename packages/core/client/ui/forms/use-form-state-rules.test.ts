// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { describe, expect, it } from 'vitest'
import { useEditFromChoices } from './use-form-edit'
import { useFormState } from './use-form-state'

const page = 'main'
const text = (key: string) => ({ key, kind: 'text', page, label: key })
const setRule = (key: string, [field, value]: string[], [target, to]: string[]) => ({
    key,
    when: [{ field, op: 'eq', value }],
    actions: [{ action: 'set_value', field: target, value: to }],
})
const definition = definitionSchema.parse({
    version: 1,
    pages: [{ key: page, title: 'Main' }],
    fields: [
        { key: 'name', kind: 'builtin', page, label: 'Name' },
        ...['status', 'reason', 'extra', 'side'].map(text),
    ],
    rules: [
        setRule('open', ['status', 'open'], ['reason', 'none']),
        setRule('chain', ['reason', 'none'], ['extra', 'set']),
        // These two work against each other
        setRule('left', ['side', 'left'], ['side', 'right']),
        setRule('right', ['side', 'right'], ['side', 'left']),
    ],
})
const form1 = { id: 'f1', definition }
const choices = { forms: [form1], defaultForm: form1, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }

interface Props {
    id?: string
    fields: Record<string, unknown>
}

function start(fields: Record<string, unknown>) {
    const h = renderHook(
        ({ id = 'w1', fields }: Props) => {
            const record = { id, name: 'N', form: 'f1', fields }
            const edit = useEditFromChoices(choices, gizmos, record, ctx)
            useFormState(definition, gizmos, edit.form, ctx, true)
            return edit
        },
        { initialProps: { fields } as Props }
    )
    const valuesOf = () => h.result.current.form.getValues()
    const set = (key: string, value: string) =>
        act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
    return { h, valuesOf, set }
}

describe('a set_value rule', () => {
    const closed = { status: 'closed', reason: 'done' }

    it('sets a value after an act of the user, and the next save writes it', async () => {
        const { h, valuesOf, set } = start(closed)
        set('status', 'open')
        expect(valuesOf()).toMatchObject({ reason: 'none', extra: 'set' })
        const result = await act(() => h.result.current.patch())
        expect(result?.fields).toMatchObject({ status: 'open', reason: 'none', extra: 'set' })
    })

    it('sets nothing when the change comes from the live record', async () => {
        const { h, valuesOf, set } = start(closed)
        h.rerender({ fields: { status: 'open', reason: 'customer called' } })
        expect(valuesOf()).toMatchObject({ status: 'open', reason: 'customer called' })
        expect(h.result.current.form.formState.isDirty).toBe(false)
        // Nor later, when the user changes another field
        set('name', 'Mine')
        const result = await act(() => h.result.current.patch())
        expect(result).toMatchObject({ columns: { name: 'Mine' }, fields: {} })
    })

    it('sets nothing when a record opens', () => {
        const { h, valuesOf } = start({ status: 'open', reason: 'first' })
        expect(valuesOf().reason).toBe('first')
        h.rerender({ id: 'w2', fields: closed })
        h.rerender({ id: 'w3', fields: { status: 'open', reason: 'third' } })
        expect(valuesOf().reason).toBe('third')
    })

    it('sets the value of an act that is in the same render as a live change', () => {
        const { h, valuesOf } = start(closed)
        act(() => {
            h.result.current.form.setValue('status', 'open', { shouldDirty: true })
            h.rerender({ fields: { ...closed, side: 'up' } })
        })
        expect(valuesOf()).toMatchObject({ reason: 'none', side: 'up' })
    })

    it('keeps what the user types over it, and sets it again after the next act', () => {
        const { valuesOf, set } = start(closed)
        set('status', 'open')
        set('reason', 'mine')
        set('name', 'M')
        expect(valuesOf().reason).toBe('mine')
        set('status', 'closed')
        set('status', 'open')
        expect(valuesOf().reason).toBe('none')
    })

    it('and one that works against it end: each sets its value one time for each act', () => {
        const { valuesOf, set } = start(closed)
        set('side', 'left')
        expect(valuesOf().side).toBe('left')
        set('name', 'M')
        expect(valuesOf().side).toBe('left')
    })
})
