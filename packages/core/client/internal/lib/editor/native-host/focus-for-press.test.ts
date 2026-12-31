// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { isUserField } from '@tinycld/core/client/ui/overlay/user-field'
import { AppState, Platform, TextInput } from 'react-native'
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
        return focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
            ? focused
            : null
    },
})

const webOS = Platform.OS
/** The web build of React Native refuses the events `blur` and `focus` of Android. */
const appEvents = new Map<string, () => void>()
beforeEach(() => {
    Platform.OS = 'ios'
    vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
        appEvents.set(event, () => listener('active'))
        return { remove: () => appEvents.delete(event) }
    })
})
afterEach(() => {
    focusInput.endPresses()
    cleanup()
    vi.restoreAllMocks()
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
    let told = Promise.resolve()
    act(() => {
        focusInput.wantForPress()
        // When the hidden input heard of the press, or the press ended
        told = focusInput.afterPress()
    })
    if (!isBefore) field.focus()
    await act(() => told)
    expect(document.activeElement === field).toBe(!isBefore)
    expect(focusInput.isWanted()).toBe(isBefore)
})

test('on Android, a press takes the focus also with no field, so the keyboard opens before the page is there', async () => {
    Platform.OS = 'android'
    const { container } = render(h(EditorFocusInput))
    await waitFor(() => expect(focusInput.isReady()).toBe(false))
    act(() => {
        focusInput.wantForPress()
    })
    const hidden = container.querySelector('textarea')
    await waitFor(() => expect(document.activeElement).toBe(hidden))
})

test('on Android, the app knows when the window of a menu has the focus', () => {
    Platform.OS = 'android'
    render(h(EditorFocusInput))
    appEvents.get('blur')?.()
    expect(focusInput.hasWindow()).toBe(false)
    appEvents.get('focus')?.()
    expect(focusInput.hasWindow()).toBe(true)
    // The next app begins with the focus
    appEvents.get('blur')?.()
    cleanup()
    expect(focusInput.hasWindow()).toBe(true)
    expect(appEvents.size).toBe(0)
})

test('iOS does not tell of the focus of a window, so the app does not listen', () => {
    render(h(EditorFocusInput))
    expect([...appEvents.keys()]).toEqual(['change'])
})

test('the kit knows that the hidden input is no field of the user', () => {
    Platform.OS = 'android'
    const { container, getByLabelText } = render(
        h('div', null, h(EditorFocusInput), h(TextInput, { 'aria-label': 'Above' }))
    )
    const [hidden, field] = container.querySelectorAll('textarea, input')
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
