import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
    focusHelpOpener,
    focusNotificationOpener,
    moreTab,
    noteHelpOpener,
    notificationBell,
} from './layer-opener'

const { cursor } = vi.hoisted(() => ({ cursor: vi.fn() }))

// Node cannot load its native files
vi.mock('react-native', () => ({
    Platform: { OS: 'android' },
    AccessibilityInfo: { sendAccessibilityEvent: (target: unknown) => cursor(target) },
}))

const mount = (ref: object, node: object | null) => Object.assign(ref, { current: node })

/** Each target of the cursor so far. An event goes out in a frame after the call. */
function sent() {
    vi.advanceTimersByTime(100)
    return cursor.mock.calls.map(([target]) => target)
}

beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16))
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    cursor.mockClear()
    mount(notificationBell, null)
    mount(moreTab, null)
})

it('gives the cursor to the bell, and with no bell to the More tab', () => {
    const bell = { name: 'bell' }
    const more = { name: 'more' }
    mount(moreTab, more)
    focusNotificationOpener()
    mount(notificationBell, bell)
    focusNotificationOpener()
    expect(sent()).toEqual([more, bell])
})

it('gives the cursor to the opener of the help one time, and not to one that is gone', () => {
    const icon = { current: {} }
    noteHelpOpener(icon as never)
    focusHelpOpener()
    focusHelpOpener()
    noteHelpOpener({ current: null })
    focusHelpOpener()
    expect(sent()).toEqual([icon.current])
})
