import { createFieldKeeper } from '@tinycld/core/client/internal/lib/editor/native-host/keep-field-focus'
import { expect, test, vi } from 'vitest'

function setup(isLocked = true) {
    const state: { focused: string | null } = { focused: 'title' }
    const focus = vi.fn((field: string) => {
        state.focused = field
    })
    const keeper = createFieldKeeper({
        isLocked: () => isLocked,
        focused: () => state.focused,
        focus,
    })
    return { state, focus, keeper }
}

test('a press on a locked text gives the focus back to the input that had it', () => {
    const { state, focus, keeper } = setup()
    keeper.start()
    // The web view takes the focus
    state.focused = null
    // A second finger
    keeper.start()
    keeper.end()
    expect(focus.mock.calls).toEqual([['title']])
    keeper.end()
    expect(focus).toHaveBeenCalledOnce()
})

test('a press on a text that the user edits leaves the focus where it goes', () => {
    const { state, focus, keeper } = setup(false)
    keeper.start()
    state.focused = null
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('a press with no input in use gives no input the focus', () => {
    const { state, focus, keeper } = setup()
    state.focused = null
    keeper.start()
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})

test('an input that keeps the focus is left alone', () => {
    const { focus, keeper } = setup()
    keeper.start()
    keeper.end()
    expect(focus).not.toHaveBeenCalled()
})
