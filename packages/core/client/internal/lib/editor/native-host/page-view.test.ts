import { expect, test, vi } from 'vitest'
import { hiddenInputProps, isPlaced, PARKED, pageViewOf } from './page-view'

interface Setup {
    /** What the app thinks. The device can be in another state. */
    focused?: 'opener' | 'field' | null
    isKeyboardVisible?: boolean
    hasOpener?: boolean
}

function setup({ focused = null, isKeyboardVisible = false, hasOpener = true }: Setup = {}) {
    const calls: string[] = []
    const view = {
        postMessage: vi.fn(),
        requestFocus: () => {
            calls.push('page')
        },
    }
    // As the input of React Native: a focus that the app thinks is there does nothing
    const opener = {
        isFocused: () => focused === 'opener',
        focus: () => {
            if (focused !== 'opener') calls.push('opener')
            focused = 'opener'
        },
        blur: () => {
            if (focused === 'opener') focused = null
        },
    }
    const page = pageViewOf(view, {
        opener: () => (hasOpener ? opener : null),
        isInputFocused: () => focused !== null,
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
    for (const isFirst of [true, false]) {
        const { page, calls } = setup()
        page.requestFocus(isFirst)
        expect(calls).toEqual(['opener', 'page'])
    }
})

// The value can be old, and the page then takes the focus with no keyboard
test('a new edit uses the input also when the app thinks that the keyboard is open', () => {
    const { page, calls } = setup({ isKeyboardVisible: true })
    page.requestFocus(true)
    expect(calls).toEqual(['opener', 'page'])
})

test('a new edit uses the input also when the app thinks that the input has the focus', () => {
    for (const isKeyboardVisible of [true, false]) {
        const { page, calls } = setup({ focused: 'opener', isKeyboardVisible })
        page.requestFocus(true)
        expect(calls).toEqual(['opener', 'page'])
    }
})

test('a later focus of the same edit leaves an open keyboard alone', () => {
    for (const focused of [null, 'opener'] as const) {
        const { page, calls } = setup({ focused, isKeyboardVisible: true })
        page.requestFocus(false)
        expect(calls).toEqual(['page'])
    }
})

// Android gives it the focus when the page moves, and the keyboard closes
test('a later focus opens a closed keyboard also when the input has the focus', () => {
    const { page, calls } = setup({ focused: 'opener' })
    page.requestFocus(false)
    expect(calls).toEqual(['opener', 'page'])
})

test('the hidden input can take the focus only during an edit', () => {
    expect(hiddenInputProps(false).editable).toBe(false)
    expect(hiddenInputProps(true).editable).toBe(true)
})

test('the hidden input keeps each key, also Enter, and a screen reader does not see it', () => {
    for (const isEditing of [true, false]) {
        expect(hiddenInputProps(isEditing)).not.toHaveProperty('value')
        expect(hiddenInputProps(isEditing)).toMatchObject({
            multiline: true,
            submitBehavior: 'newline',
            autoCapitalize: 'none',
            importantForAccessibility: 'no-hide-descendants',
            importantForAutofill: 'no',
        })
    }
})

test('the input holds the keyboard that another input opened', () => {
    const { page, calls } = setup({ focused: 'field', isKeyboardVisible: true })
    page.requestFocus(false)
    expect(calls).toEqual(['opener', 'page'])
})

test('with no such input, as on iOS, only the page takes the focus', () => {
    const { page, calls } = setup({ hasOpener: false })
    page.requestFocus(true)
    expect(calls).toEqual(['page'])
})

test('a web view has its place when it does not have the size of the parked one', () => {
    expect(isPlaced(PARKED)).toBe(false)
    expect(isPlaced({ ...PARKED, height: 72 })).toBe(true)
    expect(isPlaced({ ...PARKED, width: 390 })).toBe(true)
})

// The place of an editor that waits is not drawn on Android, and its layout has no size
test('a web view with no size has no place', () => {
    expect(isPlaced({ width: 0, height: 0 })).toBe(false)
    expect(isPlaced({ width: 390, height: 0 })).toBe(false)
})
