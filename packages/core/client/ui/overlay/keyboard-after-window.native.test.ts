import { beforeEach, expect, test, vi } from 'vitest'
import { keyboardAfterWindow } from './keyboard-after-window'
import { markAsNoUserField } from './user-field'

const device = vi.hoisted(() => ({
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
    Platform: { OS: 'android' },
    TextInput: { State: { currentlyFocusedInput: () => device.focused } },
    codegenNativeCommands: () => ({ focus: (input: unknown) => device.asked.push(input) }),
}))

/** `blur`: another window takes the focus. `focus`: the window of the app gets it back. */
function moveWindowFocus(event: 'blur' | 'focus') {
    for (const entry of device.listeners) if (entry.event === event) entry.listener()
}

function start() {
    const { start: listen, onFocus, onTouchStartCapture } = keyboardAfterWindow()
    const end = listen()
    return {
        end,
        touch: onTouchStartCapture,
        /** The event of a field reaches the app. */
        focusField: (field: object) => {
            device.focused = field
            onFocus()
        },
    }
}

beforeEach(() => {
    device.focused = null
    device.listeners.clear()
    device.asked = []
})

test('a field that took the focus below the window of a menu asks for the keyboard again', () => {
    const { focusField } = start()
    moveWindowFocus('blur')
    const field = {}
    focusField(field)
    expect(device.asked).toEqual([])
    moveWindowFocus('focus')
    expect(device.asked).toEqual([field])
    moveWindowFocus('focus')
    focusField({})
    expect(device.asked).toEqual([field])
})

test('it asks one time when its event comes after the one of the window', () => {
    const { focusField } = start()
    device.focused = {}
    moveWindowFocus('blur')
    device.focused = null
    moveWindowFocus('focus')
    expect(device.asked).toEqual([])
    const field = {}
    focusField(field)
    expect(device.asked).toEqual([field])
    focusField({})
    expect(device.asked).toEqual([field])
})

test('the hidden input of the layer does not ask, and the field after it does', () => {
    const { focusField } = start()
    const [early, late] = [{}, {}]
    markAsNoUserField(early)
    markAsNoUserField(late)
    moveWindowFocus('blur')
    focusField(early)
    moveWindowFocus('focus')
    focusField(late)
    expect(device.asked).toEqual([])
    const field = {}
    focusField(field)
    expect(device.asked).toEqual([field])
})

test('a field from before does not: the user can have closed its keyboard', () => {
    const { focusField } = start()
    const field = {}
    device.focused = field
    moveWindowFocus('blur')
    moveWindowFocus('focus')
    focusField(field)
    expect(device.asked).toEqual([])
})

test('after a touch, no field asks: its own request works then', () => {
    const { focusField, touch } = start()
    moveWindowFocus('blur')
    // The press on the row of the menu
    touch()
    moveWindowFocus('focus')
    touch()
    focusField({})
    expect(device.asked).toEqual([])
})

test('a touch in the menu does not end the wait', () => {
    const { focusField, touch } = start()
    moveWindowFocus('blur')
    touch()
    moveWindowFocus('focus')
    const field = {}
    focusField(field)
    expect(device.asked).toEqual([field])
})

test('a new loss of the window starts again', () => {
    const { focusField } = start()
    moveWindowFocus('blur')
    moveWindowFocus('focus')
    moveWindowFocus('blur')
    const field = {}
    focusField(field)
    expect(device.asked).toEqual([])
    moveWindowFocus('focus')
    expect(device.asked).toEqual([field])
})

test('with no loss of the window, no field asks', () => {
    const { focusField } = start()
    moveWindowFocus('focus')
    focusField({})
    expect(device.asked).toEqual([])
})

test('its end removes each listener', () => {
    const { end } = start()
    expect(device.listeners.size).toBeGreaterThan(0)
    end()
    expect(device.listeners.size).toBe(0)
})
