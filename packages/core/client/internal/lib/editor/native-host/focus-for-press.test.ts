// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { Platform, TextInput } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { EditorFocusInput } from './EditorPages.native'
import { focusInput } from './focus-input'

// Node cannot load the native module
vi.mock('react-native-webview', () => ({ WebView: () => null }))
// The web build of React Native does not have this reader of the focus
Object.assign(TextInput.State, {
    currentlyFocusedInput: () => {
        const focused = document.activeElement
        return focused instanceof HTMLInputElement ? focused : null
    },
})

const webOS = Platform.OS
beforeEach(() => {
    Platform.OS = 'ios'
})
afterEach(() => {
    focusInput.endPresses()
    cleanup()
    Platform.OS = webOS
})

function focusField() {
    const { getByLabelText } = render(
        h('div', null, h(EditorFocusInput), h(TextInput, { 'aria-label': 'Above' }))
    )
    const field = getByLabelText('Above')
    field.focus()
    expect(document.activeElement).toBe(field)
    return field
}

test('on iOS, a press on a text whose page is not ready takes the focus from another input', () => {
    const field = focusField()
    focusInput.wantForPress({ isPageReady: false })
    expect(document.activeElement).not.toBe(field)
})

test('on iOS, a press on a text whose page is ready leaves the focus to the page, so the keyboard stays', () => {
    const field = focusField()
    focusInput.wantForPress({ isPageReady: true })
    expect(document.activeElement).toBe(field)
    expect(focusInput.isOtherFocused()).toBe(true)
})
