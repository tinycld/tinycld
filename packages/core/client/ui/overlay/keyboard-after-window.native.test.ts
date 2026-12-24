import { beforeEach, expect, test, vi } from 'vitest'
import { askForKeyboardAfterWindow } from './keyboard-after-window'
import { markAsNoUserField } from './user-field'

const device = vi.hoisted(() => ({
    OS: 'android',
    focused: null as object | null,
    listeners: new Set<{ event: string; listener: () => void }>(),
    asked: [] as unknown[],
}))
vi.mock('react-native', () => ({
    AppState: {
        addEventListener: (event: string, listener: () => void) => {
            const entry = { event, listener }
            device.listeners.add(entry)
            return { remove: () => device.listeners.delete(entry) }
        },
    },
    Platform: device,
    TextInput: { State: { currentlyFocusedInput: () => device.focused } },
    codegenNativeCommands: () => ({ focus: (input: unknown) => device.asked.push(input) }),
}))

/** `blur`: another window takes the focus. `focus`: the window of the app gets it back. */
function moveWindowFocus(event: 'blur' | 'focus') {
    for (const entry of device.listeners) if (entry.event === event) entry.listener()
}

beforeEach(() => {
    device.OS = 'android'
    device.focused = null
    device.listeners.clear()
    device.asked = []
})

test('a field that took the focus below the window of a menu asks for the keyboard again', () => {
    askForKeyboardAfterWindow()
    moveWindowFocus('blur')
    const field = {}
    device.focused = field
    expect(device.asked).toEqual([])
    moveWindowFocus('focus')
    expect(device.asked).toEqual([field])
    moveWindowFocus('focus')
    expect(device.asked).toEqual([field])
})

test('a field from before does not: the user can have closed its keyboard', () => {
    askForKeyboardAfterWindow()
    device.focused = {}
    moveWindowFocus('blur')
    moveWindowFocus('focus')
    expect(device.asked).toEqual([])
})

test('an input that is no field of the user does not', () => {
    askForKeyboardAfterWindow()
    const opener = {}
    markAsNoUserField(opener)
    moveWindowFocus('blur')
    device.focused = opener
    moveWindowFocus('focus')
    expect(device.asked).toEqual([])
})

test('with no field in use, nothing asks', () => {
    askForKeyboardAfterWindow()
    device.focused = {}
    moveWindowFocus('blur')
    device.focused = null
    moveWindowFocus('focus')
    expect(device.asked).toEqual([])
})

test('a field that took the focus in the window of the app does not ask again', () => {
    askForKeyboardAfterWindow()
    moveWindowFocus('blur')
    moveWindowFocus('focus')
    device.focused = {}
    moveWindowFocus('focus')
    expect(device.asked).toEqual([])
})

test('its end removes each listener, and iOS has none', () => {
    const end = askForKeyboardAfterWindow()
    expect(device.listeners.size).toBeGreaterThan(0)
    end()
    expect(device.listeners.size).toBe(0)
    device.OS = 'ios'
    askForKeyboardAfterWindow()
    expect(device.listeners.size).toBe(0)
})
