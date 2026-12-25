// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UNANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Edit, OrderPage, type OrderPageProps } from './record-switch.compiled'

// The page of a record stays on the screen and goes to another record. A mounted input of react-hook-form remembers its
// first value and gives it back for each value that is missing, so these tests need the real inputs.

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const line = (id: string, item: string) => ({ id, item, qty: 1, rate: 2, amount: 2 })
const first = {
    record: {
        id: 'w1',
        name: 'First',
        subtotal: 2,
        form: 'o1',
        fields: {
            color: 'red',
            steps: [{ id: 's1', text: 'Cut', done: false }],
            parts: [{ id: 'p1', label: 'Wheel' }],
        },
    },
    lines: [line('a', 'gear')] as TableRow[] | undefined,
}
const next = {
    record: { id: 'w2', name: 'Second', subtotal: 2, form: 'o1', fields: {} },
    lines: [line('b', 'cog')] as TableRow[] | undefined,
}
const LOADING = { record: { id: 'w2' }, lines: undefined }

type Props = Omit<OrderPageProps, 'onRender'>

function open(props: Props = first) {
    let edit: Edit | undefined
    const element = (p: Props) =>
        createElement(OrderPage, {
            ...p,
            onRender: e => {
                edit = e
            },
        })
    const page = render(element(props))
    const now = () => {
        if (!edit) throw new Error('nothing was drawn')
        return edit
    }
    return {
        now,
        go: (p: Props) => act(() => page.rerender(element(p))),
        type: (label: string, value: string) =>
            fireEvent.change(screen.getByLabelText(label), { target: { value } }),
        shows: (text: string) =>
            (page.container.textContent ?? '').includes(text) ||
            [...page.container.querySelectorAll('input')].some(input => input.value === text),
        save: () => act(() => now().patch()),
    }
}

const NOTHING = { columns: {}, fields: {}, rows: {}, tables: {}, tableWrites: {}, written: {} }

describe('the page goes to another record', () => {
    it('shows no value of the first one where the next one has none, and writes none', async () => {
        const page = open()
        page.go(next)
        for (const text of ['First', 'red', 'Cut', 'Wheel', 'gear'])
            expect(page.shows(text), text).toBe(false)
        expect(page.shows('Second')).toBe(true)
        expect(page.shows('Another person')).toBe(false)
        expect(await page.save()).toEqual(NOTHING)
    })

    it('the lines of the next one load later', async () => {
        const page = open()
        page.go({ ...next, lines: undefined })
        expect(page.shows('gear')).toBe(false)
        expect(screen.queryByTestId('form-table-lines-pending')).not.toBeNull()
        expect(await page.save()).toEqual(NOTHING)
        page.go(next)
        expect(page.now().form.getValues('lines')).toEqual(next.lines)
        expect(page.shows('Another person')).toBe(false)
        expect(await page.save()).toEqual(NOTHING)
    })

    it('all of the next one loads later', async () => {
        const page = open()
        page.go(LOADING)
        for (const text of ['First', 'red', 'Cut', 'Wheel', 'gear'])
            expect(page.shows(text), text).toBe(false)
        page.go(next)
        expect(page.shows('Second')).toBe(true)
        expect(page.shows('Another person')).toBe(false)
        expect(page.now().form.formState.isDirty).toBe(false)
        expect(await page.save()).toEqual(NOTHING)
    })

    it('a text that is typed while the next one loads stays, and the row has a note', async () => {
        const page = open()
        page.go(LOADING)
        page.type('Name', 'Mine')
        page.go(next)
        expect(page.shows('Mine')).toBe(true)
        expect(page.shows('Another person changed this to Second')).toBe(true)
        expect(await page.save()).toEqual({
            ...NOTHING,
            columns: { name: 'Mine' },
            written: { name: 'Mine' },
        })
    })
})

it('a value that another person takes away goes from the input too', async () => {
    const page = open()
    page.go({ ...first, record: { ...first.record, fields: {} } })
    for (const text of ['red', 'Cut', 'Wheel']) expect(page.shows(text), text).toBe(false)
    expect(await page.save()).toEqual(NOTHING)
    page.type('Color', 'blue')
    expect(await page.save()).toEqual({
        ...NOTHING,
        fields: { color: 'blue' },
        written: { color: 'blue' },
    })
})

it('a save with no answer for minutes makes no change of a value that another person took away', async () => {
    vi.useFakeTimers()
    const withFields = (fields: object) => ({ ...first, record: { ...first.record, fields } })
    const page = open(withFields({}))
    act(() => page.now().form.setValue('color', 'blue', { shouldDirty: true }))
    await page.save()
    page.go(withFields({ color: 'blue' }))
    act(() => {
        vi.advanceTimersByTime(UNANSWERED_SAVE_MS + 1000)
    })
    page.go(withFields({}))
    expect(await page.save()).toEqual(NOTHING)
    page.go(withFields({ color: 'green' }))
    expect(page.shows('green')).toBe(true)
    expect(await page.save()).toEqual(NOTHING)
})

it('a new row stays with its newer cell when the server refuses it after the user left and came back', async () => {
    const added = line('n', 'bolt')
    const withLines = (lines: TableRow[]) => ({ ...first, lines })
    const page = open()
    act(() => page.now().form.setValue('lines', [line('a', 'gear'), added], { shouldDirty: true }))
    const sent = await page.save()
    if (!sent) throw new Error('nothing was sent')
    const optimistic = withLines([line('a', 'gear'), added])
    page.go(optimistic)
    page.go(next)
    page.go(optimistic)
    const typed = [line('a', 'gear'), line('n', 'nut')]
    act(() => page.now().form.setValue('lines', typed, { shouldDirty: true }))
    act(() => page.now().onError(new Error('No'), sent))
    page.go(first)
    expect(page.now().form.getValues('lines')).toEqual(typed)
    expect(page.shows('Another person')).toBe(false)
    const again = await page.save()
    expect(again?.tableWrites.lines?.insert.map(({ row }) => row)).toMatchObject([
        { id: 'n', item: 'nut' },
    ])
})

it('a new value that the user takes away before the answer of its save is a change', async () => {
    const page = open({ ...first, record: { ...first.record, fields: {} } })
    const set = (value: unknown) =>
        act(() => page.now().form.setValue('color', value, { shouldDirty: true }))
    set('blue')
    const sent = await page.save()
    if (!sent) throw new Error('nothing was sent')
    set(null)
    const cleared = { ...NOTHING, fields: { color: null }, written: { color: null } }
    expect(await page.save()).toEqual(cleared)
    act(() => page.now().markSaved(sent.written))
    expect(await page.save()).toEqual(cleared)
})
