// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import type { FieldErrors } from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { submitSummary } from './submit-summary'
import { AUTO_PATCH_DELAY_MS, useAutoPatch } from './use-auto-patch'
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

const NOT_SAVED = 'Lines is hidden and has a wrong value. Its changes were not saved.'

let notices: ErrorNotice[] = []
let stopNotices = () => {}
beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    stopNotices()
    vi.useRealTimers()
})
const messages = () => notices.map(({ body }) => body)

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

describe('a hidden table with a wrong cell that is not saved', () => {
    it('says so at each save of the user', async () => {
        const { save } = edit([wrong])
        await save()
        expect(messages()).toEqual([NOT_SAVED])
        await save()
        expect(messages()).toEqual([NOT_SAVED, NOT_SAVED])
    })

    it('says nothing for a table that is saved, or that the user did not change', async () => {
        await edit([{ ...a, qty: 3 }]).save()
        await edit([a]).save()
        await create([a])
        await create([])
        expect(messages()).toEqual([])
    })

    it('says so for a new record', async () => {
        await create([wrong])
        expect(messages()).toEqual([NOT_SAVED])
    })

    it('says so one time while the form saves itself, until the table changes', async () => {
        vi.useFakeTimers()
        const { result, unmount } = renderHook(() => {
            const lines = orderTables([a])
            const hook = useEditFromChoices(choices, orderFormHost, record, ctx, {}, lines)
            useAutoPatch(hook, async () => {})
            return hook
        })
        const type = async (key: string, value: unknown) => {
            // As an input of the page: `useAutoPatch` saves after a change that has the name of its field
            act(() => result.current.form.setValue(key, value, { shouldDirty: true }))
            await act(() => vi.advanceTimersByTimeAsync(AUTO_PATCH_DELAY_MS + 10))
        }
        await type('lines', [wrong])
        expect(messages()).toEqual([NOT_SAVED])
        await type('subtotal', 7)
        await type('subtotal', 8)
        expect(messages()).toEqual([NOT_SAVED])
        await type('lines', [{ ...a, qty: 'y' }])
        expect(messages()).toEqual([NOT_SAVED, NOT_SAVED])
        await act(async () => unmount())
        expect(messages()).toEqual([NOT_SAVED, NOT_SAVED])
    })
})
