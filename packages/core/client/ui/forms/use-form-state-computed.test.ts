// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { useForm } from '@tinycld/core/client/ui/form'
import { gizmos, partsDefinition } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { describe, expect, it } from 'vitest'
import { useFormState } from './use-form-state'

const ctx = { today: '2026-01-01', userId: 'u' }
const def = definitionSchema.parse({
    ...partsDefinition,
    fields: [
        ...partsDefinition.fields,
        { key: 'big_note', kind: 'text', page: 'main', label: 'Big order note', hidden: true },
    ],
    rules: [
        {
            key: 'big',
            when: [{ field: 'total_qty', op: 'gt', value: 5 }],
            actions: [{ action: 'show', field: 'big_note' }],
        },
    ],
})

function useHarness() {
    const form = useForm<FormValues>({
        defaultValues: { parts: [{ id: 'a', label: 'A', qty: 2 }] },
    })
    return { form, ...useFormState(def, gizmos, form.control, ctx) }
}

const page = 'main'
const sumDef = definitionSchema.parse({
    version: 1,
    pages: [{ key: page, title: 'Main' }],
    fields: [
        { key: 'name', kind: 'builtin', page, label: 'Name' },
        { key: 'count', kind: 'number', page, label: 'Count' },
        { key: 'other', kind: 'number', page, label: 'Other' },
        {
            key: 'sum',
            kind: 'computed',
            page,
            label: 'Sum',
            expression: { add: [{ var: 'count' }, { var: 'other' }] },
        },
    ],
    rules: [
        {
            key: 'r',
            when: [{ field: 'name', op: 'is', value: 'Hide' }],
            actions: [{ action: 'hide', field: 'count' }],
        },
    ],
})

/** The total after count 3 becomes a text and a rule hides it, beside other 4. */
function sumWithHiddenText(isStored: boolean) {
    const { result } = renderHook(() => {
        const form = useForm<FormValues>({ defaultValues: { name: 'N', count: 3, other: 4 } })
        const args = [undefined, undefined, undefined, isStored] as const
        return { form, ...useFormState(sumDef, gizmos, form.control, ctx, ...args) }
    })
    expect(result.current.computed.sum).toBe(7)
    act(() => result.current.form.setValue('count', '12 kg'))
    act(() => result.current.form.setValue('name', 'Hide'))
    expect(result.current.state.fields.count.visible).toBe(false)
    return result.current.computed.sum
}

describe('useFormState computed values', () => {
    it('a total reads the number that the save keeps for a hidden wrong one', () => {
        expect(sumWithHiddenText(true)).toBe(7)
        // A new record has no stored number, so the save sends none
        expect(sumWithHiddenText(false)).toBe(4)
    })

    it('returns live computed values and evaluates rules on them', () => {
        const { result } = renderHook(useHarness)
        expect(result.current.computed.total_qty).toBe(2)
        expect(result.current.computed.parts).toEqual([{ id: 'a', label: 'A', qty: 2, double: 4 }])
        expect(result.current.state.fields.big_note.visible).toBe(false)
        act(() => result.current.form.setValue('parts', [{ id: 'a', label: 'A', qty: 6 }]))
        expect(result.current.computed.total_qty).toBe(6)
        expect(result.current.state.fields.big_note.visible).toBe(true)
    })

    it('reacts to an edit of one nested cell', () => {
        const { result } = renderHook(useHarness)
        // FormValues types nested paths as undefined, so a cell edit goes through a loosened signature.
        const setCell = result.current.form.setValue as (name: string, value: unknown) => void
        act(() => setCell('parts.0.qty', 6))
        expect(result.current.computed.total_qty).toBe(6)
        expect(result.current.state.fields.big_note.visible).toBe(true)
    })
})
