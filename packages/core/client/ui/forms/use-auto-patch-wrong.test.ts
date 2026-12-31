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
        { key: 'size', kind: 'number', page, label: 'Size', max: 10 },
        { key: 'code', kind: 'text', page, label: 'Code', maxLength: 3 },
        { key: 'due', kind: 'date', page, label: 'Due' },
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

function start(stored: Record<string, unknown> = {}, rules: z.ZodType = lowUnderHigh) {
    const fields = { low: 1, high: 20, ...stored }
    const saves: Record<string, unknown>[] = []
    const screen = renderHook(
        ({ id }: { id: string }) => {
            const edit = useEditFromChoices(
                orders,
                orderFormHost,
                { id, name: 'N', form: 'o1', fields },
                { today: '2026-01-10', userId: 'me' },
                {},
                { lines: { rows: [], positions: {} } },
                {},
                rules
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

const nameList = (names: string) => `These fields have wrong values and were not saved: ${names}.`

/** The server can have a wrong value: an admin made a limit tighter after the save of it. */
const STORED_WRONG = [
    { key: 'size', label: 'Size', stored: 500, typed: 600 },
    { key: 'code', label: 'Code', stored: 'abcdef', typed: 'abcdefg' },
    { key: 'due', label: 'Due', stored: 'soon', typed: 'later' },
]

describe('a stored wrong value that the user changes to another wrong one', () => {
    for (const { key, label, stored, typed } of STORED_WRONG) {
        for (const [way, leave] of Object.entries(WAYS)) {
            it(`saves the other fields, and names ${label} when ${way}`, async () => {
                const started = start({ [key]: stored })
                const { saves, set } = started
                set(key, typed)
                set('memo', 'kept')
                await wait(DELAY * 10)
                expect(saves).toEqual([expect.objectContaining({ memo: 'kept', [key]: stored })])
                expect(started.screen.result.current.form.getFieldState(key).error).toBeDefined()
                await act(async () => leave(started))
                await wait(DELAY * 10)
                expect(saves).toHaveLength(1)
                expect(notices.map(n => n.body)).toEqual([nameList(label)])
            })
        }
    }
})

describe('a rule of two fields with its error on the one that did not change', () => {
    for (const [way, leave] of Object.entries(WAYS)) {
        it(`does not send the changed one, and names it when ${way}`, async () => {
            const started = start()
            const { screen, saves, set } = started
            set('low', 30)
            set('memo', 'kept')
            await wait(DELAY * 10)
            expect(saves).toEqual([expect.objectContaining({ memo: 'kept', low: 1, high: 20 })])
            expect(screen.result.current.form.getFieldState('high').error?.message).toBe(
                'High is below Low'
            )
            await act(async () => leave(started))
            await wait(DELAY * 10)
            expect(saves).toHaveLength(1)
            expect(notices.map(n => n.body)).toEqual([nameList('Low')])
        })
    }

    it('takes its error away when the changed field is correct again', async () => {
        const { screen, saves, set } = start()
        set('low', 30)
        await wait(DELAY)
        expect(saves).toEqual([])
        set('low', 5)
        await wait(DELAY)
        expect(saves).toEqual([expect.objectContaining({ low: 5, high: 20 })])
        expect(screen.result.current.form.getFieldState('high').error).toBeUndefined()
        await act(async () => screen.unmount())
        expect(notices).toEqual([])
    })

    it('does not stop a change that does not touch a problem that was there before', async () => {
        const { screen, saves, set } = start({ low: 30 })
        set('memo', 'kept')
        await wait(DELAY * 10)
        expect(saves).toEqual([expect.objectContaining({ memo: 'kept', low: 30 })])
        await act(async () => screen.unmount())
        expect(notices).toEqual([])
    })
})

/** A rule of two fields with its error on a third one: `low` and `count` together must fit under `high`. */
const underHigh = (broken: (low: number, count: number, high: number) => boolean) =>
    z.looseObject({}).superRefine((values, ctx) => {
        const { low, count, high } = values as { low?: number; count?: number; high?: number }
        if (!broken(low ?? 0, count ?? 0, high ?? 0)) return
        ctx.addIssue({ code: 'custom', path: ['high'], message: 'High is too low' })
    })

const TWO_CHANGES = [
    {
        of: 'only one breaks the rule',
        typed: [30, 15],
        rules: underHigh((low, _count, high) => low > high),
        saved: { low: 1, count: 15, memo: 'kept' },
        named: 'Low',
    },
    {
        of: 'each one breaks the rule alone',
        typed: [30, 25],
        rules: underHigh((low, count, high) => low > high || count > high),
        saved: { low: 1, count: 0, memo: 'kept' },
        named: 'Count, Low',
    },
    {
        of: 'only the two together break the rule',
        typed: [15, 15],
        rules: underHigh((low, count, high) => low + count > high),
        saved: { low: 1, count: 0, memo: 'kept' },
        named: 'Count, Low',
    },
]

describe('two changes and a rule with its error on a third field', () => {
    for (const { of, typed, rules, saved, named } of TWO_CHANGES) {
        it(`holds back the right ones when ${of}`, async () => {
            const { screen, saves, set } = start({ count: 0 }, rules)
            set('low', typed[0])
            set('count', typed[1])
            set('memo', 'kept')
            await wait(DELAY * 10)
            expect(saves).toEqual([expect.objectContaining(saved)])
            await act(async () => screen.unmount())
            await wait(DELAY * 10)
            expect(notices.map(n => n.body)).toEqual([nameList(named)])
        })
    }
})

describe('a changed field that goes back to its old value', () => {
    it('takes the error away from the field that did not change', async () => {
        const { screen, saves, set } = start()
        set('low', 30)
        await wait(DELAY)
        set('low', 1)
        await wait(DELAY)
        expect(screen.result.current.form.getFieldState('high').error).toBeUndefined()
        await act(async () => screen.unmount())
        expect(saves).toEqual([])
        expect(notices).toEqual([])
    })
})

describe('a problem of the whole record that was there before', () => {
    const closed = z.looseObject({}).superRefine((_, ctx) => {
        ctx.addIssue({ code: 'custom', path: ['root'], message: 'This order is closed' })
    })

    it('says that the changes were not saved', async () => {
        const { screen, saves, set } = start({}, closed)
        set('memo', 'kept')
        await wait(DELAY * 10)
        await act(async () => screen.unmount())
        await wait(DELAY * 10)
        expect(saves).toEqual([])
        expect(notices.map(n => n.body)).toEqual([
            'Your changes were not saved: This order is closed',
        ])
    })
})
