import type { ViewInstance } from 'react-native'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { blurNativeInside } from './hold-native-focus'
import { keyboardAfterWindow } from './keyboard-after-window'
import { markAsNoUserField } from './user-field'

const device = vi.hoisted(() => ({
    focused: null as object | null,
    listeners: new Set<{ event: string; listener: () => void }>(),
    asked: [] as unknown[],
    /** The blurs that go to Android. */
    blurred: [] as unknown[],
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
    // As `TextInputState.js` of React Native
    TextInput: {
        State: {
            currentlyFocusedInput: () => device.focused,
            focusTextInput: (input: object) => {
                if (device.focused === input) return
                device.focused = input
                device.asked.push(input)
            },
            blurTextInput: (input: object) => {
                if (device.focused !== input) return
                device.focused = null
                device.blurred.push(input)
            },
        },
    },
    codegenNativeCommands: () => ({ focus: (input: unknown) => device.asked.push(input) }),
}))

/** `blur`: another window takes the focus. `focus`: the window of the app gets it back. */
function moveWindowFocus(event: 'blur' | 'focus') {
    for (const entry of device.listeners) if (entry.event === event) entry.listener()
}

function start() {
    const { start: listen, onFocus, onBlur, onTouchStartCapture } = keyboardAfterWindow()
    const end = listen()
    return {
        end,
        touch: onTouchStartCapture,
        /** The event of a field reaches the app. */
        focusField: (field: object) => {
            device.focused = field
            onFocus()
        },
        blurField: (field: object) => {
            if (device.focused === field) device.focused = null
            onBlur({ target: field })
        },
    }
}

/** A layer opens with its hidden input and a field with `autoFocus`. The field has the focus at the end, in both orders. */
function openLayer({ focusField, blurField }: ReturnType<typeof start>, isFieldFirst: boolean) {
    const holder = {}
    markAsNoUserField(holder)
    const field = { isConnected: true }
    if (isFieldFirst) focusField(field)
    focusField(holder)
    blurField(holder)
    if (!isFieldFirst) focusField(field)
    return { field, holder }
}
const ORDERS = [
    ['in the real order', false],
    ['with the field first', true],
] as const

beforeEach(() => {
    device.focused = null
    device.listeners.clear()
    device.asked = []
    device.blurred = []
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

describe.each(ORDERS)('the events of a new layer come %s', (_, isFieldFirst) => {
    test('its field has the focus, also with no menu', () => {
        const { field } = openLayer(start(), isFieldFirst)
        expect(device.focused).toBe(field)
    })

    test('its field asks for the keyboard when the window of the menu is gone', () => {
        const app = start()
        moveWindowFocus('blur')
        const { field } = openLayer(app, isFieldFirst)
        device.asked = []
        moveWindowFocus('focus')
        expect(device.asked).toEqual([field])
    })

    test('its field asks for the keyboard when the window was back before', () => {
        const app = start()
        moveWindowFocus('blur')
        moveWindowFocus('focus')
        const { field } = openLayer(app, isFieldFirst)
        expect(new Set(device.asked)).toEqual(new Set([field]))
    })

    // If not, Android gives the focus of the removed field to a field of the page
    test('its field loses the focus when the layer closes, and the next layer is the same', () => {
        const app = start()
        for (const _layer of [1, 2]) {
            const { field } = openLayer(app, isFieldFirst)
            blurNativeInside({ contains: (input: unknown) => input === field } as ViewInstance)
            expect(device.blurred).toEqual([field])
            app.blurField(field)
            expect(device.focused).toBeNull()
            device.blurred = []
        }
    })

    // The user can have closed its keyboard
    test('its field stays without the focus when a layer with no field opens and closes above it', () => {
        const app = start()
        const { field, holder } = openLayer(app, isFieldFirst)
        device.asked = []
        app.blurField(field)
        app.focusField(holder)
        app.blurField(holder)
        expect(device.focused).toBeNull()
        expect(device.asked).toEqual([])
    })
})

test('the blur of the hidden input leaves the focus of the field that the user went to', () => {
    const app = start()
    const { holder } = openLayer(app, true)
    const other = { isConnected: true }
    app.focusField(other)
    device.asked = []
    app.blurField(holder)
    expect(device.focused).toBe(other)
    expect(device.asked).toEqual([])
})

// The hidden input is not new, so its events do not wait
test('the field of a new page keeps the focus that it took from an old hidden input', () => {
    const app = start()
    const holder = {}
    markAsNoUserField(holder)
    app.focusField(holder)
    app.blurField(holder)
    const field = { isConnected: true }
    app.focusField(field)
    expect(device.focused).toBe(field)
    expect(device.asked).toEqual([])
})

test('a field that is gone does not get the focus back', () => {
    const app = start()
    const holder = {}
    markAsNoUserField(holder)
    app.focusField({ isConnected: false })
    app.focusField(holder)
    app.blurField(holder)
    expect(device.focused).toBeNull()
    expect(device.asked).toEqual([])
})

test('two hidden inputs do not give the focus to each other', () => {
    const app = start()
    const [first, second] = [{ isConnected: true }, { isConnected: true }]
    markAsNoUserField(first)
    markAsNoUserField(second)
    app.focusField(first)
    app.focusField(second)
    app.blurField(second)
    expect(device.focused).toBeNull()
    expect(device.asked).toEqual([])
})

test('its end removes each listener', () => {
    const { end } = start()
    expect(device.listeners.size).toBeGreaterThan(0)
    end()
    expect(device.listeners.size).toBe(0)
})
