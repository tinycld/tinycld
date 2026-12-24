// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import type { FieldErrors } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { submitSummary } from './submit-summary'
import { useCreateFromChoices } from './use-form-create'
import { useEditFromChoices } from './use-form-edit'
import { useFormState } from './use-form-state'

// A table that a rule hides is saved, unless a cell is wrong: nobody can correct a cell that is not on the screen

const definition = definitionSchema.parse({
    ...orderDefinition,
    rules: [
        {
            key: 'r',
            when: [{ field: 'name', op: 'eq', value: 'Hide' }],
            actions: [{ action: 'hide', field: 'lines' }],
        },
    ],
})
const form = { id: 'o1', definition }
const choices = { forms: [form], defaultForm: form, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }
const record = { id: 'w1', name: 'Hide', subtotal: 6, form: 'o1', fields: {} }
const a = { id: 'a', item: 'gear', qty: 2, rate: 3, amount: 6 }
const wrong = { ...a, qty: 'x' }

/** A rule of the host over the whole record: no line of more than 50, and no text in place of a number. */
const recordSchema = z
    .object({ lines: z.array(z.object({ qty: z.unknown() })).optional() })
    .superRefine(({ lines = [] }, issues) => {
        const refuse = (message: string) =>
            issues.addIssue({ code: 'custom', path: ['lines'], message })
        for (const { qty } of lines) {
            if (typeof qty === 'string') refuse('Not a number')
            if (Number(qty) > 50) refuse('Too many')
        }
    })

function edit(lines: TableRow[], schema?: typeof recordSchema) {
    const { result } = renderHook(() => {
        const args = [record, ctx, {}, orderTables([a]), {}, schema] as const
        const hook = useEditFromChoices(choices, orderFormHost, ...args)
        return { ...hook, errors: hook.form.formState.errors }
    })
    const type = (key: string, value: unknown) =>
        act(() => result.current.form.setValue(key, value, { shouldDirty: true }))
    type('lines', lines)
    return {
        type,
        form: result.current.form,
        save: () => act(() => result.current.patch()),
        /** What the page of the record lists above the form. */
        summary: () => {
            const errors: FieldErrors = { lines: result.current.form.getFieldState('lines').error }
            const state = { isSubmitted: false, attempted: false, hiddenKeys: ['lines'] }
            return submitSummary({ ...state, errors }, 'root').errors.lines?.message
        },
    }
}

async function create(lines: TableRow[], schema?: typeof recordSchema) {
    const { result } = renderHook(() =>
        useCreateFromChoices(choices, orderFormHost, 'o1', ctx, { name: 'Hide', lines }, {}, schema)
    )
    return act(() => result.current.submit())
}

describe('the schema of the whole record', () => {
    it('stops the save of a hidden table with a message', async () => {
        const { save, summary, type } = edit([{ ...a, qty: 60 }], recordSchema)
        expect(await save()).toBeNull()
        expect(summary()).toBe('Lines: Too many')
        type('lines', [{ ...a, qty: 40 }])
        expect(await save()).not.toBeNull()
        expect(summary()).toBeUndefined()
    })

    it('does not read a hidden row that the save leaves out', async () => {
        const { save, type } = edit([wrong], recordSchema)
        type('name', 'Hide')
        expect(await save()).toMatchObject({ tables: {} })
        expect((await create([wrong], recordSchema))?.tables).toEqual({ lines: [] })
    })

    it('does not read it for the errors on the screen either', () => {
        const { form } = edit([wrong], recordSchema)
        const { result } = renderHook(() =>
            useFormState(definition, orderFormHost, form, ctx, true, {}, recordSchema, true)
        )
        expect(result.current.schema.safeParse(form.getValues()).success).toBe(true)
    })
})
