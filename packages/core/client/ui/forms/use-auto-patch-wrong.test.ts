// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    orderDefinition,
    orderFormHost,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { useAutoPatch } from './use-auto-patch'
import { useEditFromChoices } from './use-form-edit'

// A form that saves itself and has a wrong field: the other fields are saved, and the user learns of the wrong one.

const DELAY = 300
const page = orderDefinition.pages[0].key
const definition = definitionSchema.parse({
    ...orderDefinition,
    fields: [
        ...orderDefinition.fields,
        { key: 'memo', kind: 'text', page, label: 'Memo' },
        { key: 'count', kind: 'number', page, label: 'Count' },
        { key: 'low', kind: 'number', page, label: 'Low' },
        { key: 'high', kind: 'number', page, label: 'High' },
    ],
})
const orderForm = { id: 'o1', definition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }

/** A rule of the whole record: the error is on one of its two fields. */
const lowUnderHigh = z.looseObject({}).superRefine((values, ctx) => {
    const { low, high } = values as { low?: number | null; high?: number | null }
    if (typeof low !== 'number' || typeof high !== 'number' || low <= high) return
    ctx.addIssue({ code: 'custom', path: ['high'], message: 'High is below Low' })
})

let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeEach(() => {
    vi.useFakeTimers()
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    stopNotices()
    forgetSaves()
    vi.useRealTimers()
})

function start() {
    const saves: Record<string, unknown>[] = []
    const screen = renderHook(
        ({ id }: { id: string }) => {
            const edit = useEditFromChoices(
                orders,
                orderFormHost,
                { id, name: 'N', form: 'o1', fields: { low: 1, high: 20 } },
                { today: '2026-01-10', userId: 'me' },
                {},
                { lines: { rows: [], positions: {} } },
                {},
                lowUnderHigh
            )
            useAutoPatch(
                edit,
                async ({ columns, fields }) => {
                    saves.push({ ...columns, ...fields })
                },
                DELAY
            )
            return edit
        },
        { initialProps: { id: 'w1' } }
    )
    const set = (key: string, value: unknown) =>
        act(() => screen.result.current.form.setValue(key, value, { shouldDirty: true }))
    return { screen, saves, set }
}
type Started = ReturnType<typeof start>

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const WAYS = {
    'the screen closes': ({ screen }: Started) => screen.unmount(),
    'the form goes to another record': ({ screen }: Started) => screen.rerender({ id: 'w2' }),
}

describe('a wrong field', () => {
    for (const [way, leave] of Object.entries(WAYS)) {
        it(`does not stop the other fields, and is named when ${way}`, async () => {
            const started = start()
            const { saves, set } = started
            set('count', 'abc')
            set('memo', 'kept')
            await wait(DELAY)
            expect(saves).toEqual([expect.objectContaining({ memo: 'kept' })])
            expect(saves[0]).not.toHaveProperty('count')
            expect(notices).toEqual([])
            await act(async () => leave(started))
            await wait(DELAY)
            expect(saves).toHaveLength(1)
            expect(notices.map(n => n.body)).toEqual([
                'These fields have wrong values and were not saved: Count.',
            ])
        })
    }

    it('stays a change, and is saved when it is correct', async () => {
        const { screen, saves, set } = start()
        set('count', 'abc')
        set('memo', 'kept')
        await wait(DELAY)
        set('count', 4)
        await wait(DELAY)
        expect(saves.at(-1)).toMatchObject({ memo: 'kept', count: 4 })
        await act(async () => screen.unmount())
        expect(saves).toHaveLength(2)
        expect(notices).toEqual([])
    })

    it('takes each field with it that is wrong only together with it', async () => {
        const started = start()
        const { saves, set } = started
        // `low` alone fits the stored `high`, and only the two together are wrong
        set('low', 10)
        set('high', 5)
        set('memo', 'kept')
        await wait(DELAY)
        expect(saves).toEqual([expect.objectContaining({ memo: 'kept', low: 1, high: 20 })])
        await act(async () => started.screen.unmount())
        expect(notices.map(n => n.body)).toEqual([
            'These fields have wrong values and were not saved: Low, High.',
        ])
    })
})
