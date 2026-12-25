// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UNANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type LiveRow, RowPage, type RowPageProps } from './live-row.compiled'

// With the real inputs: a mounted input of react-hook-form remembers its first value, and gives it back for each value
// that is missing. The values of one row went into the next one that way.

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const FIRST = { name: 'r1', values: { a: 'one', b: 'two', c: 'three', d: undefined, files: [] } }
const LOADING = { name: 'r2', values: undefined }
const NEXT = { name: 'r2', values: { a: 'four', b: 'five', c: 'six', d: undefined, files: [] } }

type Props = Omit<RowPageProps, 'onRender'>

function open(first: Props) {
    let live: LiveRow | undefined
    const element = (props: Props) =>
        createElement(RowPage, {
            ...props,
            onRender: now => {
                live = now
            },
        })
    const page = render(element(first))
    const now = () => {
        if (!live) throw new Error('nothing was drawn')
        return live
    }
    const input = (field: string) => screen.getByLabelText<HTMLInputElement>(field)
    return {
        now,
        go: (props: Props) => act(() => page.rerender(element(props))),
        type: (field: string, value: string) =>
            fireEvent.change(input(field), { target: { value } }),
        /** As a choice that the user takes away. */
        clear: (field: 'd') => act(() => now().form.setValue(field, null, { shouldDirty: true })),
        shown: () => ['a', 'b', 'c'].map(field => input(field).value),
        shownIn: (field: string) => input(field).value,
        notes: () => screen.queryAllByRole('alert').map(note => note.textContent),
        changes: () => act(() => now().changes()),
    }
}

it('another row that loads takes nothing of the first one', async () => {
    const page = open(FIRST)
    page.go(LOADING)
    expect(page.shown()).toEqual(['', '', ''])
    expect(page.now().isDirty).toBe(false)
    page.go(NEXT)
    expect(page.shown()).toEqual(['four', 'five', 'six'])
    expect(page.notes()).toEqual([])
    expect(page.now().isDirty).toBe(false)
    expect(await page.changes()).toEqual({})
})

it('a text that was typed in the first row does not go into the next one', async () => {
    const page = open(FIRST)
    page.type('a', 'mine')
    page.go(LOADING)
    page.go(NEXT)
    expect(page.shown()).toEqual(['four', 'five', 'six'])
    expect(await page.changes()).toEqual({})
})

it.each([
    ['the first row', () => open(LOADING)],
    [
        'another row',
        () => {
            const page = open(FIRST)
            page.go(LOADING)
            return page
        },
    ],
])('a text that is typed while %s loads is a change', async (_name, start) => {
    const page = start()
    expect(page.now().isDirty).toBe(false)
    page.type('a', 'mine')
    // `useLeaveGuard` asks with it
    expect(page.now().isDirty).toBe(true)
    page.go(NEXT)
    expect(page.shown()).toEqual(['mine', 'five', 'six'])
    expect(page.notes()).toEqual(['Another person changed this to four'])
    expect(page.now().isDirty).toBe(true)
    expect(await page.changes()).toEqual({ a: 'mine' })
})

it('a value that the row lacks is a change when the user gives it', async () => {
    const page = open(FIRST)
    expect(await page.changes()).toEqual({})
    page.type('d', 'mine')
    expect(await page.changes()).toEqual({ d: 'mine' })
})

it('a new value that the user takes away before the answer of its save is a change', async () => {
    const page = open(FIRST)
    page.type('d', 'mine')
    const sent = await page.changes()
    if (!sent) throw new Error('nothing was sent')
    page.clear('d')
    // Not `undefined`, which a write leaves out
    expect(await page.changes()).toStrictEqual({ d: null })
    act(() => {
        page.now().markSaved(sent)
    })
    expect(await page.changes()).toStrictEqual({ d: null })
})

it('a save with no answer for minutes makes no change of a value that another person took away', async () => {
    vi.useFakeTimers()
    const withD = (d: string) => ({ ...FIRST, values: { ...FIRST.values, d } })
    const page = open(FIRST)
    page.type('d', 'mine')
    await page.changes()
    page.go(withD('mine'))
    act(() => {
        vi.advanceTimersByTime(UNANSWERED_SAVE_MS + 1000)
    })
    page.go(FIRST)
    expect(page.shownIn('d')).toBe('')
    expect(page.now().isDirty).toBe(false)
    expect(await page.changes()).toEqual({})
    page.go(withD('theirs'))
    expect(page.shownIn('d')).toBe('theirs')
    expect(await page.changes()).toEqual({})
})

describe('the user saves, goes to another row and comes back before the server refuses the save', () => {
    const withA = (a: string) => ({ ...FIRST, values: { ...FIRST.values, a } })

    /** The store shows a save at once, so the form that comes back starts with the value of the save. */
    async function comeBack() {
        const page = open(FIRST)
        page.type('a', 'mine')
        const sent = await page.changes()
        if (!sent) throw new Error('nothing was sent')
        page.go(withA('mine'))
        page.go(NEXT)
        page.go(withA('mine'))
        const refuse = () => act(() => page.now().onError(new Error('No'), sent))
        return { ...page, refuse }
    }
    type Page = Awaited<ReturnType<typeof comeBack>>

    const orders: [string, (page: Page, stored: string) => void][] = [
        [
            'the form hears of it first',
            (page, stored) => {
                page.refuse()
                page.go(withA(stored))
            },
        ],
        [
            'the store hears of it first',
            (page, stored) => {
                page.go(withA(stored))
                page.refuse()
            },
        ],
    ]

    it.each(orders)('a newer text stays with no note: %s', async (_name, end) => {
        const page = await comeBack()
        page.type('a', 'newer')
        end(page, 'one')
        expect(page.shown()).toEqual(['newer', 'two', 'three'])
        expect(page.notes()).toEqual([])
        expect(page.now().isDirty).toBe(true)
        expect(await page.changes()).toEqual({ a: 'newer' })
    })

    it('there is no note before the store takes the value back', async () => {
        const page = await comeBack()
        page.type('a', 'newer')
        page.refuse()
        expect(page.shownIn('a')).toBe('newer')
        expect(page.notes()).toEqual([])
    })

    it.each(orders)('a change of another person has its note: %s', async (_name, end) => {
        const page = await comeBack()
        page.type('a', 'newer')
        end(page, 'theirs')
        expect(page.shown()).toEqual(['newer', 'two', 'three'])
        expect(page.notes()).toEqual(['Another person changed this to theirs'])
        expect(await page.changes()).toEqual({ a: 'newer' })
    })

    it.each(orders)('a field with no newer text follows the row: %s', async (_name, end) => {
        const page = await comeBack()
        page.type('b', 'newer')
        end(page, 'one')
        expect(page.shown()).toEqual(['one', 'newer', 'three'])
        expect(page.notes()).toEqual([])
        expect(await page.changes()).toEqual({ b: 'newer' })
    })
})

it('an input that draws another field takes no value of the field before', async () => {
    const page = open(FIRST)
    page.go({ ...FIRST, order: ['d', 'a', 'c'] })
    expect(page.shownIn('d')).toBe('')
    expect(page.shown()).toEqual(['one', 'two', 'three'])
    expect(page.now().isDirty).toBe(false)
    expect(await page.changes()).toEqual({})
})

it('a field that the user cleared while the row loads is a change, with a note', async () => {
    const page = open(LOADING)
    page.type('a', 'mine')
    page.type('a', '')
    page.go(NEXT)
    expect(page.shown()).toEqual(['', 'five', 'six'])
    expect(page.notes()).toEqual(['Another person changed this to four'])
    expect(page.now().isDirty).toBe(true)
})
