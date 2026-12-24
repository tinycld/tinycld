// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { isUserField } from '@tinycld/core/client/ui/overlay/user-field'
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

// The order that a device gave while JS was busy: the press, the focus of the field, and then the hidden input is enabled
test.each([
    ['after the press, keeps the focus', false],
    ['before the press, loses it to the hidden input', true],
])('on Android, a field that the user went to %s', async (_, isBefore) => {
    Platform.OS = 'android'
    const { getByLabelText } = render(
        h('div', null, h(EditorFocusInput), h(TextInput, { 'aria-label': 'Above' }))
    )
    await waitFor(() => expect(focusInput.isReady()).toBe(false))
    const field = getByLabelText('Above')
    if (isBefore) field.focus()
    act(() => {
        focusInput.wantForPress()
    })
    if (!isBefore) field.focus()
    await act(() => new Promise(resolve => setTimeout(resolve, 100)))
    expect(document.activeElement === field).toBe(!isBefore)
    expect(focusInput.isWanted()).toBe(isBefore)
})

test('the kit knows that the hidden input is no field of the user', () => {
    Platform.OS = 'android'
    const { container, getByLabelText } = render(
        h('div', null, h(EditorFocusInput), h(TextInput, { 'aria-label': 'Above' }))
    )
    const [hidden, field] = container.querySelectorAll('input')
    expect(field).toBe(getByLabelText('Above'))
    expect(isUserField(hidden)).toBe(false)
    expect(isUserField(field)).toBe(true)
})

test('on iOS, a press on a text whose page is not ready takes the focus from another input', () => {
    const field = focusField()
    focusInput.wantForPress({ isPageReady: false })
    expect(document.activeElement).not.toBe(field)
})

test('on iOS, a press on a text whose page is ready leaves the focus to the page, so the keyboard stays', () => {
    const field = focusField()
    focusInput.wantForPress({ isPageReady: true })
    expect(document.activeElement).toBe(field)
    expect(focusInput.otherFocused()).toBe(field)
})
