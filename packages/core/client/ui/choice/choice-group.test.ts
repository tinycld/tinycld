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
}

function Group({ arrowKeys, start = 'a', isDisabled, without = [] }: GroupProps) {
    const [value, setValue] = useState(start)
    return h(ChoiceGroup, {
        label: 'Letter',
        arrowKeys,
        value,
        isDisabled,
        options: ['a', 'b', 'c'].map(letter => ({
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

/** Presses the key on the option with the focus. True when the browser does nothing more with it, such as a scroll. */
function press(key: string, more: object = {}) {
    const target = document.activeElement
    if (!target) throw new Error('nothing has the focus')
    return !fireEvent.keyDown(target, { key, ...more })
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

it('chooses one time while the user holds Space, and not the option that is chosen', () => {
    show({ arrowKeys: 'move' })
    focus('b')
    press(' ')
    expect(press(' ', { repeat: true })).toBe(true)
    press(' ')
    expect(onChoose.mock.calls).toEqual([['b']])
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
