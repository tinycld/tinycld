// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import { useForm } from '@tinycld/core/client/ui/form'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import type { PatchResult } from './use-form-edit'
import { useEditFromChoices } from './use-form-edit'
import { newRecordDraft } from './use-live-draft'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
    forgetSaves()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const draft = newRecordDraft('w1', {})
const w1 = {
    recordId: 'w1',
    recordKey: 'w1',
    recordDraft: () => draft,
    isReady: true,
    lostSource: { definition: undefined, stored: null },
    isLostFieldGone: () => false,
    keepLostMessage: () => {},
    recheck: () => {},
}

function setUp(patchResult: PatchResult | null) {
    const save = vi.fn(async () => {})
    const markSaved = vi.fn()
    const markFailed = vi.fn()
    const patch = vi.fn(async (): Promise<PatchResult | null> => patchResult)
    const hook = renderHook(() => {
        const form = useForm<FormValues>({ defaultValues: { name: 'a', sev: 'low' } })
        useAutoPatch({ ...w1, form, patch, markSaved, markFailed }, save, 300)
        return form
    })
    return { hook, save, markSaved, patch }
}

describe('useAutoPatch', () => {
    it('patches once after the last change settles and marks the written keys saved', async () => {
        const split = {
            columns: { name: 'b' },
            fields: { sev: 'high' },
            rows: {},
            tables: {},
            tableWrites: {},
        }
        const written = { name: 'b', sev: 'high' }
        const { hook, save, markSaved, patch } = setUp({ ...split, written })
        act(() => hook.result.current.setValue('name', 'b', { shouldDirty: true }))
        act(() => hook.result.current.setValue('sev', 'high', { shouldDirty: true }))
        expect(patch).not.toHaveBeenCalled()
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(patch).toHaveBeenCalledTimes(1)
        expect(save).toHaveBeenCalledWith(split)
        expect(markSaved).toHaveBeenCalledWith(written)
    })

    it('does nothing when the patch finds no valid change', async () => {
        const { hook, save, markSaved } = setUp(null)
        act(() => hook.result.current.setValue('name', '', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(save).not.toHaveBeenCalled()
        expect(markSaved).not.toHaveBeenCalled()
    })

    it('runs one more patch after a save when a change landed during it', async () => {
        let release = () => {}
        const save = vi.fn(
            () =>
                new Promise<void>(resolve => {
                    release = resolve
                })
        )
        const patch = vi.fn(
            async (): Promise<PatchResult | null> => ({
                columns: { name: 'x' },
                fields: {},
                rows: {},
                tables: {},
                tableWrites: {},
                written: { name: 'x' },
            })
        )
        const markSaved = vi.fn()
        const markFailed = vi.fn()
        const hook = renderHook(() => {
            const form = useForm<FormValues>({ defaultValues: { name: 'a' } })
            useAutoPatch({ ...w1, form, patch, markSaved, markFailed }, save, 300)
            return form
        })
        act(() => hook.result.current.setValue('name', 'b', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(save).toHaveBeenCalledTimes(1)
        act(() => hook.result.current.setValue('name', 'c', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(patch).toHaveBeenCalledTimes(1) // waits for the save in flight
        await act(async () => {
            release()
            await Promise.resolve()
        })
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(patch).toHaveBeenCalledTimes(2)
    })

    it('does not patch on a reset that only mirrors the saved row', async () => {
        const { hook, patch } = setUp(null)
        act(() => hook.result.current.reset({ name: 'a', sev: 'low' }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(patch).not.toHaveBeenCalled()
    })

    it('logs a failed save once and leaves the form dirty', async () => {
        const failure = new Error('write refused')
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const save = vi.fn(async () => {
            throw failure
        })
        const markSaved = vi.fn()
        const markFailed = vi.fn()
        const written = { name: 'b' }
        const patch = vi.fn(
            async (): Promise<PatchResult | null> => ({
                columns: { name: 'b' },
                fields: {},
                rows: {},
                tables: {},
                tableWrites: {},
                written,
            })
        )
        const hook = renderHook(() => {
            const form = useForm<FormValues>({ defaultValues: { name: 'a' } })
            useAutoPatch({ ...w1, form, patch, markSaved, markFailed }, save, 300)
            return form
        })
        act(() => hook.result.current.setValue('name', 'b', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(logged.mock.calls).toEqual([['[forms.auto-patch]', failure, { recordId: 'w1' }]])
        expect(markSaved).not.toHaveBeenCalled()
        expect(markFailed.mock.calls).toEqual([[written, failure]])
        expect(hook.result.current.getFieldState('name').isDirty).toBe(true)
    })

    it('flushes a pending change when the screen unmounts', async () => {
        const split = { columns: { name: 'b' }, fields: {}, rows: {}, tables: {}, tableWrites: {} }
        const { hook, save } = setUp({ ...split, written: { name: 'b' } })
        act(() => hook.result.current.setValue('name', 'b', { shouldDirty: true }))
        hook.unmount()
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(save).toHaveBeenCalledWith(split)
    })
})

const gizmoForm = {
    id: 'f2',
    definition: definitionSchema.parse({
        ...defaultDefinitionFor(widgetHost),
        fields: [
            ...defaultDefinitionFor(widgetHost).fields,
            { key: 'severity', kind: 'text', page: 'main', label: 'Severity' },
        ],
    }),
}
const choices = { forms: [gizmoForm], defaultForm: gizmoForm, isReady: true }

describe('useAutoPatch with the real edit hook', () => {
    const record = {
        id: 'w1',
        name: 'N',
        due: null,
        notes: '',
        owner: '',
        form: 'f2',
        fields: { severity: 'low' },
    }
    const ctx = { today: '2026-01-10', userId: 'me' }

    it('writes an edit typed while the previous save is in flight', async () => {
        const releases: (() => void)[] = []
        const save = vi.fn(
            (_split: SplitValues) =>
                new Promise<void>(resolve => {
                    releases.push(resolve)
                })
        )
        const hook = renderHook(() => {
            const edit = useEditFromChoices(choices, gizmos, record, ctx)
            useAutoPatch(edit, save, 300)
            return edit.form
        })
        act(() => hook.result.current.setValue('name', 'b', { shouldDirty: true }))
        act(() => hook.result.current.setValue('severity', 'high', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        expect(save).toHaveBeenCalledTimes(1)
        act(() => hook.result.current.setValue('name', 'c', { shouldDirty: true }))
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300)
        })
        await act(async () => {
            releases[0]()
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(save).toHaveBeenCalledTimes(2)
        expect(save.mock.calls[1][0]).toMatchObject({ columns: { name: 'c' } })
        expect(hook.result.current.getValues('name')).toBe('c')
    })
})
