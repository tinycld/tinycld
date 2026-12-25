// @vitest-environment happy-dom
import { createFieldKeeper } from '@tinycld/core/client/internal/lib/editor/native-host/keep-field-focus'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'requestAnimationFrame', 'cancelAnimationFrame'] })
})
afterEach(() => {
    vi.useRealTimers()
})

function setup(isLocked = true) {
    const state: { focused: string | null; isThere: boolean } = { focused: 'title', isThere: true }
    const focus = vi.fn((field: string) => {
        state.focused = field
    })
    const keeper = createFieldKeeper({
        isLocked: () => isLocked,
        focused: () => state.focused,
        isThere: () => state.isThere,
        focus,
    })
    return { state, focus, keeper }
}

type Keeper = ReturnType<typeof setup>['keeper']

const touch = (pageY = 100, fingers = 1) => ({ pageX: 50, pageY, touches: Array(fingers).fill(0) })

test('a tap on a locked text gives the focus back to the input that had it', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    // The web view takes the focus
    state.focused = null
    // A finger is never fully still
    keeper.move(touch(104))
    keeper.end()
    expect(focus.mock.calls).toEqual([['title']])
    keeper.end()
    expect(focus).toHaveBeenCalledOnce()
})

test('an input that loses the focus after the finger is up gets it back, one time', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    vi.advanceTimersByTime(300)
    expect(focus).not.toHaveBeenCalled()
    state.focused = null
    vi.advanceTimersByTime(20)
    expect(focus.mock.calls).toEqual([['title']])
    // The app takes the focus away later
    state.focused = null
    vi.advanceTimersByTime(1000)
    expect(focus).toHaveBeenCalledOnce()
})

test('an input that the user leaves later does not get the focus back', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    vi.advanceTimersByTime(700)
    state.focused = null
    vi.advanceTimersByTime(1000)
    expect(focus).not.toHaveBeenCalled()
})

test('the user goes to another input directly after the tap', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    state.focused = 'body'
    vi.advanceTimersByTime(20)
    state.focused = null
    vi.advanceTimersByTime(1000)
    expect(focus).not.toHaveBeenCalled()
})

test('the second one of two quick taps keeps the input of the first one', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    state.focused = null
    keeper.start(touch())
    vi.advanceTimersByTime(20)
    expect(focus).not.toHaveBeenCalled()
    keeper.end()
    expect(focus.mock.calls).toEqual([['title']])
})

test('a scroll directly after a tap ends the wait of the tap', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    keeper.start(touch())
    keeper.move(touch(160))
    state.focused = null
    vi.advanceTimersByTime(1000)
    expect(focus).not.toHaveBeenCalled()
})

test('a long press, which selects a word, gives no input the focus', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    vi.advanceTimersByTime(500)
    state.focused = null
    keeper.end()
    vi.advanceTimersByTime(1000)
    expect(focus).not.toHaveBeenCalled()
})

test.each([
    ['a scroll', (keeper: Keeper) => keeper.move(touch(160))],
    ['a press that a scroll view took over', (keeper: Keeper) => keeper.cancel()],
    ['a second finger', (keeper: Keeper) => keeper.start(touch(100, 2))],
])('%s gives no input the focus', (_name, interrupt) => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    state.focused = null
    interrupt(keeper)
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('a press with no end does not keep its input for the next press', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    state.focused = 'body'
    keeper.start(touch())
    state.focused = null
    keeper.end()
    expect(focus.mock.calls).toEqual([['body']])
})

test('an input that left the screen gets no focus', () => {
    const { state, focus, keeper } = setup()
    keeper.start(touch())
    state.focused = null
    state.isThere = false
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('a press on a text that the user edits leaves the focus where it goes', () => {
    const { state, focus, keeper } = setup(false)
    keeper.start(touch())
    state.focused = null
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('a press with no input in use gives no input the focus', () => {
    const { state, focus, keeper } = setup()
    state.focused = null
    keeper.start(touch())
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('an input that keeps the focus is left alone', () => {
    const { focus, keeper } = setup()
    keeper.start(touch())
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})
