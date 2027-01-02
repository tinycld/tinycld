import { openHelp } from '@tinycld/core/client/lib/help/open-help'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useHelpStore } from './help/store'
import {
    focusHelpOpener,
    focusNotificationOpener,
    moreTab,
    noteHelpOpener,
    notificationBell,
} from './layer-opener'

const { cursor } = vi.hoisted(() => ({ cursor: vi.fn() }))

// Node cannot load its native files, and the same for those of the key store that this imports
vi.mock('@ferrobase/client/packages', () => ({ helpLinkTarget: () => null }))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({ secureStorage: () => ({}) }))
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
    const bell = { name: 'bell', isConnected: true }
    const more = { name: 'more', isConnected: true }
    mount(moreTab, more)
    focusNotificationOpener()
    mount(notificationBell, bell)
    focusNotificationOpener()
    expect(sent()).toEqual([more, bell])
})

it('gives the cursor to the opener of the help one time, and not to one that is gone', () => {
    const icon = { current: { isConnected: true } }
    noteHelpOpener(icon as never)
    focusHelpOpener()
    focusHelpOpener()
    noteHelpOpener({ current: null })
    focusHelpOpener()
    expect(sent()).toEqual([icon.current])
})

it('forgets an opener that got no cursor back when the help opens by another way', () => {
    // A path change closes the help with no restore, so the opener stays noted
    noteHelpOpener({ current: { isConnected: true } } as never)
    openHelp('core:getting-started')
    focusHelpOpener()
    expect(sent()).toEqual([])
    useHelpStore.getState().close()
})
