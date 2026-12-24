// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, expect, it } from 'vitest'
import { type Create, NewOrder } from './form-switch.compiled'

// With the real inputs: a mounted input of react-hook-form gives its first value back for a value that is missing.

afterEach(cleanup)

function open() {
    let create: Create | undefined
    render(
        createElement(NewOrder, {
            onRender: now => {
                create = now
            },
        })
    )
    const now = () => {
        if (!create) throw new Error('nothing was drawn')
        return create
    }
    const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
    return {
        type: (label: string, value: string) =>
            fireEvent.change(input(label), { target: { value } }),
        shown: () => ['Color', 'Count'].map(label => input(label).value),
        switchTo: (id: string) => act(() => now().switchForm(id)),
        submit: () => act(() => now().submit()),
    }
}

it('a value that the user cleared does not come back in another form', async () => {
    const page = open()
    expect(page.shown()).toEqual(['red', '3'])
    page.type('Color', '')
    page.type('Count', '')
    page.switchTo('b')
    expect(page.shown()).toEqual(['', ''])
    const sent = await page.submit()
    // An empty field that nobody touched is no key of a new record
    expect(sent?.fields).toEqual({})
})

it('a value that the user cleared gets the default of the next form', () => {
    const page = open()
    page.type('Color', '')
    page.type('Count', '')
    page.switchTo('b')
    page.switchTo('a')
    expect(page.shown()).toEqual(['red', '3'])
})

it('a typed value goes along to the next form', async () => {
    const page = open()
    page.type('Color', 'blue')
    page.switchTo('b')
    expect(page.shown()).toEqual(['blue', '3'])
    expect((await page.submit())?.fields).toEqual({ color: 'blue', count: 3 })
})
