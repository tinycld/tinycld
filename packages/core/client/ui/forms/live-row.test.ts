// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, expect, it } from 'vitest'
import { type LiveRow, RowPage, type RowPageProps } from './live-row.compiled'

// With the real inputs: a mounted input of react-hook-form remembers its first value, and gives it back for each value
// that is missing. The values of one row went into the next one that way.

afterEach(cleanup)

const FIRST = { name: 'r1', values: { a: 'one', b: 'two', c: 'three' } }
const LOADING = { name: 'r2', values: undefined }
const NEXT = { name: 'r2', values: { a: 'four', b: 'five', c: 'six' } }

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
        shown: () => ['a', 'b', 'c'].map(field => input(field).value),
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

it('a field that the user cleared while the row loads is a change, with a note', async () => {
    const page = open(LOADING)
    page.type('a', 'mine')
    page.type('a', '')
    page.go(NEXT)
    expect(page.shown()).toEqual(['', 'five', 'six'])
    expect(page.notes()).toEqual(['Another person changed this to four'])
    expect(page.now().isDirty).toBe(true)
})
