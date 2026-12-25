import { createFieldKeeper } from '@tinycld/core/client/internal/lib/editor/native-host/keep-field-focus'
import { expect, test, vi } from 'vitest'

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
