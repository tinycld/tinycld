// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useKeyboardInset } from './use-keyboard-inset'

type KeyboardListener = (event: { endCoordinates: { screenY: number } }) => void
const { listeners } = vi.hoisted(() => ({ listeners: new Map<string, KeyboardListener>() }))

vi.mock('react-native', async importOriginal => ({
    ...(await importOriginal<object>()),
    Platform: { OS: 'ios' },
    Keyboard: {
        addListener: (name: string, listener: KeyboardListener) => {
            listeners.set(name, listener)
            return { remove: () => listeners.delete(name) }
        },
    },
}))

const post = vi.fn(() => true)
// It ends at 700
const measure = vi.fn(async () => ({ y: 100, height: 600 }))

beforeEach(() => {
    post.mockReset().mockReturnValue(true)
})
afterEach(() => listeners.clear())

async function fire(name: string, screenY = 0) {
    listeners.get(name)?.({ endCoordinates: { screenY } })
    await measure.mock.results.at(-1)?.value
}
const inset = (bottom: number) => [
    { namespace: 'app', type: 'keyboard-inset', payload: { bottom } },
]

test('the page gets the part that the keyboard covers, and zero when it goes', async () => {
    renderHook(() => useKeyboardInset(post, measure, true))
    await fire('keyboardDidShow', 500)
    await fire('keyboardDidShow', 500)
    await fire('keyboardWillHide')
    expect(post.mock.calls).toEqual([inset(210), inset(0)])
})

test('an editor above the keyboard needs no room', async () => {
    renderHook(() => useKeyboardInset(post, measure, true))
    await fire('keyboardDidShow', 800)
    expect(post).not.toHaveBeenCalled()
})

test('a page that did not get the message gets it at the next event', async () => {
    post.mockReturnValueOnce(false)
    renderHook(() => useKeyboardInset(post, measure, true))
    await fire('keyboardDidShow', 500)
    await fire('keyboardDidShow', 500)
    expect(post.mock.calls).toEqual([inset(210), inset(210)])
})

test('a keyboard that goes while the editor is measured covers nothing', async () => {
    renderHook(() => useKeyboardInset(post, measure, true))
    listeners.get('keyboardDidShow')?.({ endCoordinates: { screenY: 500 } })
    await fire('keyboardWillHide')
    expect(post).not.toHaveBeenCalled()
})

test('it listens only while it is on', () => {
    const { rerender, unmount } = renderHook(isOn => useKeyboardInset(post, measure, isOn), {
        initialProps: false,
    })
    expect(listeners.size).toBe(0)
    rerender(true)
    expect(listeners.size).toBe(2)
    unmount()
    expect(listeners.size).toBe(0)
})
