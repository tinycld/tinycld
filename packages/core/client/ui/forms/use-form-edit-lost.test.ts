// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import { type PatchResult, useEditFromChoices } from './use-form-edit'
import { useFormState } from './use-form-state'

// A save of an edit form gets no answer, and the store takes it back. The server can have it, so what the user types
// then is a change against both: the value that the store shows, and the one that was sent.

const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }
const ctx = { today: '2026-01-10', userId: 'me' }
const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')
const DELAY = 300

const line = (id: string, qty = 1): TableRow => ({
    id,
    item: `item ${id}`,
    qty,
    rate: 1,
    amount: qty,
})
const [a, b, c] = ['a', 'b', 'c'].map(id => line(id))

interface Props {
    name?: string
    lines: TableRow[]
}

const useEdit = ({ name = 'N', lines }: Props) =>
    useEditFromChoices(
        orders,
        orderFormHost,
        { id: 'w1', name, subtotal: 2, form: 'o1', fields: {} },
        ctx,
        {},
        orderTables(lines)
    )
const start = (initialProps: Props) => renderHook(useEdit, { initialProps })
type Hook = ReturnType<typeof start>

const set = (h: Hook, key: string, value: unknown) =>
    act(() => h.result.current.form.setValue(key, value, { shouldDirty: true }))
const linesOf = (h: Hook) => h.result.current.form.getValues('lines') as TableRow[]
const isDirty = (h: Hook, key = 'lines') => h.result.current.form.getFieldState(key).isDirty
const notesOf = (h: Hook, key = 'lines') => fieldNotesOf(h.result.current.form.control, key)
const patch = async (h: Hook): Promise<PatchResult> => {
    const result = await act(() => h.result.current.patch())
    if (!result) throw new Error('the patch was refused')
    return result
}
const planOf = ({ tableWrites: { lines } }: Omit<PatchResult, 'written'>) => ({
    insert: (lines?.insert ?? []).map(({ row }) => row.id),
    update: (lines?.update ?? []).map(({ id, cells }) => [id, cells]),
    remove: lines?.remove ?? [],
})

let stopNotices = () => {}
beforeEach(() => {
    vi.useFakeTimers()
    stopNotices = onErrorNotice(() => {})
})
afterEach(() => {
    stopNotices()
    forgetSaves()
    vi.useRealTimers()
    vi.restoreAllMocks()
})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Saves what the form has. No answer comes, and the store shows `stored` again. */
async function loseSave(h: Hook, sent: Props, stored: Props) {
    const result = await patch(h)
    h.rerender(sent)
    h.rerender(stored)
    act(() => h.result.current.onError(NO_ANSWER, result))
}

describe('after a lost answer', () => {
    const STORED: Props = { lines: [a, b] }
    const SENT: Props = { name: 'Mine', lines: [line('a', 3), b] }

    /** The user changed the name and a cell, lost the save, and typed the old values again. */
    async function startWithOldValues() {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        set(h, 'lines.0.qty', 3)
        await loseSave(h, SENT, STORED)
        set(h, 'name', 'N')
        set(h, 'lines.0.qty', 1)
        return h
    }

    it('the old values are changes, and a save sends them', async () => {
        const h = await startWithOldValues()
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        const again = await patch(h)
        expect(again.columns).toMatchObject({ name: 'N' })
        // The server can have the total of the other quantity too
        expect(planOf(again)).toEqual({
            insert: [],
            update: [['a', { qty: 1, amount: 1 }]],
            remove: [],
        })
        act(() => h.result.current.markSaved(again.written))
        expect(h.result.current.form.formState.isDirty).toBe(false)
    })

    it('the old values stay when the sent ones come, with no note', async () => {
        const h = await startWithOldValues()
        h.rerender(SENT)
        expect(h.result.current.form.getValues('name')).toBe('N')
        expect(linesOf(h)[0].qty).toBe(1)
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        expect([notesOf(h, 'name'), notesOf(h)]).toEqual([undefined, undefined])
        const again = await patch(h)
        expect(again.columns).toMatchObject({ name: 'N' })
        expect(planOf(again).update).toEqual([['a', { qty: 1, amount: 1 }]])
    })

    it('the sent values make the form clean when they come and the user typed nothing more', async () => {
        const h = start(STORED)
        set(h, 'name', 'Mine')
        set(h, 'lines.0.qty', 3)
        await loseSave(h, SENT, STORED)
        expect([isDirty(h, 'name'), isDirty(h)]).toEqual([true, true])
        h.rerender(SENT)
        expect(h.result.current.form.formState.isDirty).toBe(false)
        expect([notesOf(h, 'name'), notesOf(h)]).toEqual([undefined, undefined])
    })

    it('a line that the user added and removed again stays removed when it comes', async () => {
        const h = start(STORED)
        set(h, 'lines', [a, b, c])
        await loseSave(h, { lines: [a, b, c] }, STORED)
        set(h, 'lines', [a, b])
        expect(isDirty(h)).toBe(true)
        // The store has no such line, so the host cannot remove it yet
        expect(planOf(await patch(h)).remove).toEqual([])
        h.rerender({ lines: [a, b, c] })
        expect(linesOf(h).map(({ id }) => id)).toEqual(['a', 'b'])
        expect(isDirty(h)).toBe(true)
        expect(planOf(await patch(h))).toEqual({ insert: [], update: [], remove: ['c'] })
    })

    it('a line that the user removed and put back is added again when it goes', async () => {
        const h = start(STORED)
        set(h, 'lines', [a])
        await loseSave(h, { lines: [a] }, STORED)
        set(h, 'lines', [a, b])
        h.rerender({ lines: [a] })
        expect(linesOf(h).map(({ id }) => id)).toEqual(['a', 'b'])
        expect(planOf(await patch(h)).insert).toEqual(['b'])
    })

    it('the state of the form reads the stored values, and not the sign of the lost save', async () => {
        const h = await startWithOldValues()
        const { form, definition } = h.result.current
        if (!definition) throw new Error('no definition')
        const state = renderHook(() =>
            useFormState(definition, orderFormHost, form, ctx, true, undefined, undefined, true)
        )
        expect(state.result.current.computed.subtotal).toBe(2)
        expect(form.getValues('lines')).toHaveLength(2)
    })
})

describe('useAutoPatch after a lost answer', () => {
    function startAuto() {
        const save = vi.fn<(split: Omit<PatchResult, 'written'>) => Promise<void>>()
        save.mockResolvedValue()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const h = renderHook(
            (props: Props) => {
                const edit = useEdit(props)
                useAutoPatch(edit, save, DELAY)
                return edit
            },
            { initialProps: { lines: [a, b] } as Props }
        )
        const columns = () => save.mock.calls.map(([split]) => split.columns.name)
        return { h, save, columns }
    }

    it('the old value that the user types again is sent one time', async () => {
        const { h, save, columns } = startAuto()
        save.mockRejectedValueOnce(NO_ANSWER)
        set(h, 'name', 'Mine')
        await wait(DELAY)
        expect(columns()).toEqual(['Mine'])
        // The form does not send by itself
        await wait(DELAY * 100)
        expect(save).toHaveBeenCalledTimes(1)
        set(h, 'name', 'N')
        await wait(DELAY)
        expect(columns()).toEqual(['Mine', 'N'])
        await wait(DELAY * 100)
        h.unmount()
        await vi.advanceTimersByTimeAsync(0)
        expect(save).toHaveBeenCalledTimes(2)
    })

    it('the row that comes starts no save', async () => {
        const { h, save } = startAuto()
        save.mockRejectedValueOnce(NO_ANSWER)
        set(h, 'name', 'Mine')
        await wait(DELAY)
        h.rerender({ name: 'Mine', lines: [a, b] })
        await wait(DELAY * 100)
        h.unmount()
        await vi.advanceTimersByTimeAsync(0)
        expect(save).toHaveBeenCalledTimes(1)
    })
})
