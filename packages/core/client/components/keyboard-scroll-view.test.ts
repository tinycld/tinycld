// @vitest-environment happy-dom
//
// The keyboard of a phone opens for a field that has a button below it. A document of a test has no layout, so the test
// gives each place.
import { act, cleanup, render, screen } from '@testing-library/react'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { PreAuthScreen } from '@tinycld/core/client/internal/components/connect/PreAuthScreen'
import { offsetBelowField } from '@tinycld/core/client/internal/components/reveal-below-field'
import { createRef, type ReactNode } from 'react'
import { Keyboard, Platform, type ScrollViewInstance, TextInput } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../tests/element'
import { setOS } from '../../../../tests/native-os'

type Listener = (event: { endCoordinates: { screenY: number }; duration: number }) => void

const webOS = Platform.OS
const listeners = new Map<string, Listener>()
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
const KEYBOARD_TOP = 500
const FIELD = { y: 440, height: 48 }

const boxOf = (y: number, height: number) => new DOMRect(0, y, 400, height)

beforeEach(() => {
    setOS('android')
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
    ) {
        return this.tagName === 'INPUT' ? boxOf(FIELD.y, FIELD.height) : boxOf(100, 700)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
        this: HTMLElement
    ) {
        return this.tagName === 'INPUT' ? FIELD.height : 700
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(run => {
        frames.set(++frameId, run)
        return frameId
    })
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(id => {
        frames.delete(Number(id))
    })
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
        listeners.set(name, listener)
        return { remove: () => listeners.delete(name) }
    }) as unknown as typeof Keyboard.addListener)
})

afterEach(() => {
    cleanup()
    listeners.clear()
    frames.clear()
    vi.restoreAllMocks()
    Platform.OS = webOS
})

const fields = [
    h(TextInput, { key: 'first', testID: 'first' }),
    h(TextInput, { key: 'inside', testID: 'inside' }),
]

const openKeyboard = (focused: 'inside' | 'outside', stickyHeaderIndices?: number[]) =>
    openKeyboardOn(h(KeyboardScrollView, { stickyHeaderIndices }, ...fields), focused)

async function openKeyboardOn(page: ReactNode, focused: 'inside' | 'outside') {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scroll').mockImplementation(() => {})
    render(h('div', null, page, h(TextInput, { testID: 'outside' })))
    act(() => screen.getByTestId(focused).focus())
    const show = listeners.get(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow')
    act(() => show?.({ endCoordinates: { screenY: KEYBOARD_TOP }, duration: 0 }))
    await places()
    await nextFrame()
    await nextFrame()
    return scrolled
}

// React Native Web gives each place one task later: of the page, then of the page and the field again
async function places() {
    for (let step = 0; step < 3; step++)
        await act(() => new Promise<void>(resolve => setTimeout(resolve, 5)))
}

const nextFrame = async () => {
    act(() => {
        const waiting = [...frames.values()]
        frames.clear()
        for (const run of waiting) run(0)
    })
    await places()
}

test.each([
    'android',
    'ios',
] as const)('the page asks for the offset that shows the button on %s', async os => {
    setOS(os)
    const scrolled = await openKeyboard('inside')
    expect(scrolled).toHaveBeenCalledWith(
        expect.objectContaining({ top: FIELD.y + FIELD.height + 80 - KEYBOARD_TOP })
    )
})

// On Android, a scroll that comes before the scroll view is smaller does not bring the button into view
test('the page scrolls only after the frame in which its scroll view gets smaller', async () => {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scroll').mockImplementation(() => {})
    render(h(KeyboardScrollView, null, ...fields))
    act(() => screen.getByTestId('inside').focus())
    act(() =>
        listeners.get('keyboardDidShow')?.({
            endCoordinates: { screenY: KEYBOARD_TOP },
            duration: 0,
        })
    )
    await places()
    await nextFrame()
    expect(scrolled).not.toHaveBeenCalled()
    await nextFrame()
    expect(scrolled).toHaveBeenCalledTimes(1)
})

test('the page scrolls again when the user goes to another field with the keyboard open', async () => {
    const onFocus = vi.fn()
    const scrolled = await openKeyboardOn(h(KeyboardScrollView, { onFocus }, ...fields), 'inside')
    scrolled.mockClear()
    act(() => screen.getByTestId('first').focus())
    await places()
    await nextFrame()
    await nextFrame()
    expect(scrolled).toHaveBeenCalledTimes(1)
    expect(onFocus).toHaveBeenCalledTimes(2)
})

test('the page scrolls again when the user comes back to a field from one outside the page', async () => {
    const scrolled = await openKeyboard('inside')
    act(() => screen.getByTestId('outside').focus())
    act(() => screen.getByTestId('first').focus())
    act(() => screen.getByTestId('outside').focus())
    await places()
    await nextFrame()
    await nextFrame()
    scrolled.mockClear()
    act(() => screen.getByTestId('first').focus())
    await places()
    await nextFrame()
    await nextFrame()
    expect(scrolled).toHaveBeenCalledTimes(1)
})

test.each([
    'android',
    'ios',
] as const)('a page before the sign-in has room for the hint and the button on %s', async os => {
    setOS(os)
    const scrolled = await openKeyboardOn(h(PreAuthScreen, null, ...fields), 'inside')
    expect(scrolled).toHaveBeenCalledWith(
        expect.objectContaining({ top: FIELD.y + FIELD.height + 140 - KEYBOARD_TOP })
    )
})

// The field would go below the pinned row
test('a page with a pinned row stays, and one with an empty list of them scrolls', async () => {
    expect(await openKeyboard('inside', [0])).not.toHaveBeenCalled()
    cleanup()
    expect(await openKeyboard('inside', [])).toHaveBeenCalled()
})

// The page of a form scrolls to a field with an error
test.each(['android', 'ios'] as const)('a page gives its scroll view to a ref on %s', os => {
    setOS(os)
    const ref = createRef<ScrollViewInstance>()
    render(h(KeyboardScrollView, { ref }, h(TextInput)))
    expect(ref.current?.scrollTo).toBeTypeOf('function')
    cleanup()
    expect(ref.current).toBeNull()
})

test('the page stays when the field is not in it', async () => {
    expect(await openKeyboard('outside')).not.toHaveBeenCalled()
})

test('a field with room below it does not move, and a field stays in view', () => {
    const view = { below: 80, viewTop: 100, viewBottom: 500, offset: 10 }
    expect(offsetBelowField({ ...view, fieldTop: 300, fieldBottom: 348 })).toBeNull()
    // A field of many lines: only its top can stay
    expect(offsetBelowField({ ...view, fieldTop: 132, fieldBottom: 600 })).toBe(10 + 20)
    expect(offsetBelowField({ ...view, fieldTop: 105, fieldBottom: 600 })).toBeNull()
})
