// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ArrowKeys, ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

afterEach(cleanup)

const onChoose = vi.fn()

interface GroupProps {
    arrowKeys: ArrowKeys
    start?: string | null
    isDisabled?: boolean
    /** The options that the user cannot choose. */
    without?: string[]
    /** An option that the list does not have. */
    gone?: string
}

function Group({ arrowKeys, start = 'a', isDisabled, without = [], gone }: GroupProps) {
    const [value, setValue] = useState(start)
    return h(ChoiceGroup, {
        label: 'Letter',
        arrowKeys,
        value,
        isDisabled,
        options: ['a', 'b', 'c']
            .filter(letter => letter !== gone)
            .map(letter => ({
                value: letter,
                label: letter,
                isDisabled: without.includes(letter),
                content: null,
            })),
        onChoose: (letter: string) => {
            onChoose(letter)
            setValue(letter)
        },
    })
}

function show(props: GroupProps) {
    onChoose.mockClear()
    return render(h(Group, props))
}

const option = (letter: string) => screen.getByRole('radio', { name: letter })
const focused = () => document.activeElement?.getAttribute('aria-label')
const chosen = () =>
    screen
        .getAllByRole('radio')
        .filter(radio => radio.getAttribute('aria-checked') === 'true')
        .map(radio => radio.getAttribute('aria-label'))
const tabStops = () =>
    screen
        .getAllByRole('radio')
        .filter(radio => radio.tabIndex === 0)
        .map(radio => radio.getAttribute('aria-label'))

function withFocus() {
    if (!document.activeElement) throw new Error('nothing has the focus')
    return document.activeElement
}

/** Holds the key on the option with the focus. True when the browser does nothing more with it, such as a scroll. */
const hold = (key: string, more: object = {}) => !fireEvent.keyDown(withFocus(), { key, ...more })
const letGo = (key: string) => fireEvent.keyUp(withFocus(), { key })

function press(key: string, more: object = {}) {
    const isStopped = hold(key, more)
    letGo(key)
    return isStopped
}

const focus = (letter: string) => act(() => option(letter).focus())

it('chooses with an arrow key, Home and End, and goes around at each end', () => {
    show({ arrowKeys: 'choose' })
    focus('a')
    const steps = ['ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']
    const after = steps.map(key => {
        expect(press(key)).toBe(true)
        expect(chosen()).toEqual([focused()])
        return focused()
    })
    expect(after).toEqual(['b', 'c', 'a', 'c', 'b', 'a', 'c'])
    expect(onChoose.mock.calls.flat()).toEqual(after)
})

it('only moves the focus with those keys, and Space chooses', () => {
    show({ arrowKeys: 'move' })
    focus('a')
    const after = ['ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'Home', 'ArrowDown'].map(key => {
        expect(press(key)).toBe(true)
        return focused()
    })
    expect(after).toEqual(['b', 'c', 'a', 'c', 'a', 'b'])
    expect(onChoose).not.toHaveBeenCalled()
    expect(chosen()).toEqual(['a'])

    expect(press(' ')).toBe(true)
    expect(onChoose.mock.calls).toEqual([['b']])
    expect(chosen()).toEqual(['b'])
    expect(focused()).toBe('b')
})

it('chooses when the user lets go of Space, and not the option that is chosen', () => {
    show({ arrowKeys: 'move' })
    focus('b')
    hold(' ')
    expect(hold(' ', { repeat: true })).toBe(true)
    expect(onChoose).not.toHaveBeenCalled()
    letGo(' ')
    press(' ')
    expect(onChoose.mock.calls).toEqual([['b']])
})

it('chooses at once with an arrow key, also when no keyup comes', () => {
    show({ arrowKeys: 'choose' })
    focus('a')
    hold('ArrowRight')
    expect(onChoose.mock.calls).toEqual([['b']])
})

it('chooses only the first and the last option while the user holds an arrow key', () => {
    show({ arrowKeys: 'choose' })
    focus('a')
    hold('ArrowRight')
    for (let step = 0; step < 4; step++) hold('ArrowRight', { repeat: true })
    expect(focused()).toBe('c')
    expect(onChoose.mock.calls).toEqual([['b']])
    letGo('ArrowRight')
    expect(onChoose.mock.calls).toEqual([['b'], ['c']])
})

it('has one stop for Tab: the chosen option, or the one with the focus', () => {
    show({ arrowKeys: 'move', start: 'b' })
    expect(tabStops()).toEqual(['b'])
    focus('b')
    press('ArrowRight')
    // With the stop still on "b", Shift+Tab would stay in the group
    expect(tabStops()).toEqual(['c'])
    act(() => option('c').blur())
    expect(tabStops()).toEqual(['b'])
})

it('forgets the focus on an option that goes away', () => {
    const { rerender } = show({ arrowKeys: 'move' })
    focus('c')
    expect(tabStops()).toEqual(['c'])
    rerender(h(Group, { arrowKeys: 'move', gone: 'c' }))
    expect(tabStops()).toEqual(['a'])
    rerender(h(Group, { arrowKeys: 'move' }))
    expect(tabStops()).toEqual(['a'])
})

it('stops on the first option that can be chosen when none is chosen', () => {
    show({ arrowKeys: 'choose', start: null, without: ['a'] })
    expect(tabStops()).toEqual(['b'])
})

it('goes past a disabled option', () => {
    show({ arrowKeys: 'choose', without: ['b'] })
    focus('a')
    press('ArrowRight')
    expect(focused()).toBe('c')
    press('ArrowLeft')
    expect(focused()).toBe('a')
})

it('does nothing in a disabled group, and the page does not scroll', () => {
    show({ arrowKeys: 'choose', isDisabled: true })
    expect(tabStops()).toEqual([])
    focus('b')
    for (const key of [' ', 'ArrowRight', 'Home']) expect(press(key)).toBe(true)
    fireEvent.click(option('c'))
    expect(focused()).toBe('b')
    expect(onChoose).not.toHaveBeenCalled()
})

it('leaves each other key to the browser', () => {
    show({ arrowKeys: 'choose' })
    focus('b')
    expect(press('x')).toBe(false)
    // The browser goes back
    expect(press('ArrowLeft', { altKey: true })).toBe(false)
    expect(press('ArrowLeft', { metaKey: true })).toBe(false)
    expect(onChoose).not.toHaveBeenCalled()
})
