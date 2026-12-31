// @vitest-environment happy-dom
//
// The body of a sheet gets smaller when the keyboard opens. A document of a test has no layout, so the test gives each
// place and tells the new height itself.
import { act, cleanup, render, screen } from '@testing-library/react'
import {
    offsetInLayer,
    useRevealInLayer,
} from '@tinycld/core/client/internal/components/reveal-below-field'
import { Keyboard, type LayoutChangeEvent, type ScrollViewInstance, TextInput } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// The web build of React Native does not have this reader of the focus
Object.assign(TextInput.State, {
    currentlyFocusedInput: () => {
        const focused = document.activeElement
        return focused instanceof HTMLInputElement ? focused : null
    },
})

const VIEW = { top: 100, height: 300 }
const FIELD = { top: 340, height: 48 }
const BELOW = 80

const scrollTo = vi.fn()
let hooks: ReturnType<typeof useRevealInLayer>

const measured =
    ({ top, height }: typeof VIEW) =>
    (answer: (x: number, y: number, w: number, h: number) => void) =>
        answer(0, top, 400, height)

function Body() {
    hooks = useRevealInLayer(BELOW)
    return h(TextInput, { testID: 'field' })
}

const layout = (height: number) =>
    act(() => hooks.onLayout({ nativeEvent: { layout: { height } } } as LayoutChangeEvent))

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    render(h('div', null, h(Body), h(TextInput, { testID: 'other' })))
    const field = screen.getByTestId('field')
    Object.assign(field, { measureInWindow: measured(FIELD) })
    hooks.ref.current = {
        contains: (input: unknown) => input === field,
        measureInWindow: measured(VIEW),
        scrollTo,
    } as unknown as ScrollViewInstance
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    scrollTo.mockClear()
})

const frames = () => act(() => vi.advanceTimersByTime(50))
const focus = (testID: string) => act(() => screen.getByTestId(testID).focus())
const NEEDED = FIELD.top + FIELD.height + BELOW - (VIEW.top + VIEW.height)

test('the body scrolls to what is below the field when its height changes', () => {
    focus('field')
    layout(500)
    frames()
    expect(scrollTo).not.toHaveBeenCalled()
    layout(300)
    frames()
    expect(scrollTo.mock.calls).toEqual([[{ y: NEEDED, animated: true }]])
})

test('the same height, or a field of another place, does nothing', () => {
    focus('field')
    layout(300)
    layout(300)
    frames()
    focus('other')
    layout(200)
    frames()
    expect(scrollTo).not.toHaveBeenCalled()
})

test('with the keyboard open, it scrolls for the next field too', () => {
    focus('field')
    hooks.onFocus()
    frames()
    expect(scrollTo).not.toHaveBeenCalled()
    vi.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    hooks.onFocus()
    frames()
    expect(scrollTo).toHaveBeenCalledTimes(1)
})

// A turn back to portrait gives more room with the keyboard open. Without it, the user closed the keyboard
test('with more room, the body scrolls only when the keyboard is open', () => {
    focus('field')
    layout(200)
    layout(250)
    frames()
    scrollTo.mockClear()
    layout(300)
    frames()
    expect(scrollTo).not.toHaveBeenCalled()
    vi.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    layout(310)
    frames()
    expect(scrollTo).toHaveBeenCalledTimes(1)
})

test('a field above the visible part comes back with its label, and a long one with a part in sight stays', () => {
    const view = { below: BELOW, viewTop: 100, viewBottom: 400, offset: 300 }
    const above = { fieldTop: 20, fieldBottom: 68 }
    expect(offsetInLayer({ ...view, ...above })).toBe(300 - 120)
    // Its lower half is in sight
    expect(offsetInLayer({ ...view, fieldTop: 80, fieldBottom: 128 })).toBe(300 - 60)
    // Landscape with the keyboard open: the whole field, and as much of the label as there is room for
    expect(offsetInLayer({ ...view, ...above, viewBottom: 167 })).toBe(300 - 99)
    expect(offsetInLayer({ ...view, fieldTop: 20, fieldBottom: 420 })).toBeNull()
})
