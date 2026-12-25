import { createFieldKeeper } from '@tinycld/core/client/internal/lib/editor/native-host/keep-field-focus'
import { expect, test, vi } from 'vitest'

function setup() {
    const state: Record<'isThere' | 'hasKeyboard' | 'isInEditor', boolean> & {
        focused: string | null
    } = {
        focused: 'title',
        isThere: true,
        hasKeyboard: true,
        isInEditor: false,
    }
    const focus = vi.fn((field: string) => {
        state.focused = field
    })
    const keeper = createFieldKeeper({
        focused: () => state.focused,
        isEditorFocused: () => state.isInEditor,
        isKeyboardVisible: () => state.hasKeyboard,
        isThere: () => state.isThere,
        focus,
    })
    return { state, focus, keeper }
}

test('a tap that took the focus gives it back to the input that had it, one time', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = null
    keeper.giveBack()
    expect(focus.mock.calls).toEqual([['title']])
    // Nobody touched the page again
    state.focused = null
    keeper.giveBack()
    expect(focus).toHaveBeenCalledOnce()
})

test('a touch that the page says nothing of leaves the focus where it goes', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = null
    expect(focus).not.toHaveBeenCalled()
})

test('the second one of two quick taps keeps the input of the first one', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = null
    keeper.noteTouch()
    keeper.giveBack()
    expect(focus.mock.calls).toEqual([['title']])
})

test('the input of the last touch counts', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = 'body'
    keeper.noteTouch()
    state.focused = null
    keeper.giveBack()
    expect(focus.mock.calls).toEqual([['body']])
})

test('another input that the user went to keeps the focus', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = 'body'
    keeper.giveBack()
    expect(focus).not.toHaveBeenCalled()
})

test('an input that the user left for another editor does not get the focus back', () => {
    const { state, focus, keeper } = setup()
    // A scroll of the locked text
    keeper.noteTouch()
    state.focused = null
    state.isInEditor = true
    keeper.noteTouch()
    state.isInEditor = false
    keeper.giveBack()
    expect(focus).not.toHaveBeenCalled()
})

test('a keyboard that the user closed stays closed', () => {
    const { state, focus, keeper } = setup()
    state.hasKeyboard = false
    keeper.noteTouch()
    state.focused = null
    keeper.giveBack()
    expect(focus).not.toHaveBeenCalled()
})

test('an input that left the screen gets no focus', () => {
    const { state, focus, keeper } = setup()
    keeper.noteTouch()
    state.focused = null
    state.isThere = false
    keeper.giveBack()
    expect(focus).not.toHaveBeenCalled()
})

test('a tap with no input in use gives no input the focus', () => {
    const { state, focus, keeper } = setup()
    state.focused = null
    keeper.noteTouch()
    keeper.giveBack()
    expect(focus).not.toHaveBeenCalled()
})
