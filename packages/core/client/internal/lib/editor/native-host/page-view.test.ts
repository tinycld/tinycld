import { expect, test, vi } from 'vitest'
import { isPlaced, PARKED, pageViewOf } from './page-view'

function setup({ isInputFocused = false, isKeyboardVisible = false, hasOpener = true } = {}) {
    const calls: string[] = []
    const view = {
        postMessage: vi.fn(),
        requestFocus: () => {
            calls.push('page')
        },
    }
    const opener = {
        focus: () => {
            calls.push('opener')
        },
    }
    const page = pageViewOf(view, {
        opener: () => (hasOpener ? opener : null),
        isInputFocused: () => isInputFocused,
        isKeyboardVisible: () => isKeyboardVisible,
    })
    return { calls, view, page }
}

test('a message goes to the web view', () => {
    const { page, view } = setup()
    page.postMessage('x')
    expect(view.postMessage.mock.calls).toEqual([['x']])
})

test('the input opens the keyboard before the page takes the focus', () => {
    const { page, calls } = setup()
    page.requestFocus()
    expect(calls).toEqual(['opener', 'page'])
})

test('an open keyboard goes on with the page', () => {
    const { page, calls } = setup({ isKeyboardVisible: true })
    page.requestFocus()
    expect(calls).toEqual(['page'])
})

test('the input holds the keyboard that another input opened', () => {
    const { page, calls } = setup({ isKeyboardVisible: true, isInputFocused: true })
    page.requestFocus()
    expect(calls).toEqual(['opener', 'page'])
})

test('with no such input, as on iOS, only the page takes the focus', () => {
    const { page, calls } = setup({ hasOpener: false })
    page.requestFocus()
    expect(calls).toEqual(['page'])
})

test('a web view has its place when it does not have the size of the parked one', () => {
    expect(isPlaced(PARKED)).toBe(false)
    expect(isPlaced({ ...PARKED, height: 72 })).toBe(true)
    expect(isPlaced({ ...PARKED, width: 390 })).toBe(true)
})
