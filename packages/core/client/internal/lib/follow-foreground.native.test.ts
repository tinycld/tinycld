import { followForeground } from '@tinycld/core/client/internal/lib/follow-foreground'
import { log } from '@tinycld/core/client/lib/logger'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { expect, onTestFinished, test, vi } from 'vitest'

const appState = vi.hoisted(() => ({ change: (_state: string) => {} }))

// Node cannot load the native files of these packages
vi.mock('one', () => ({ One: { Storage: localStorage } }))
vi.mock('react-native', () => ({
    Platform: { OS: 'ios' },
    AppState: {
        currentState: 'active',
        addEventListener: (_event: string, listener: (state: string) => void) => {
            appState.change = listener
            return { remove: () => {} }
        },
    },
}))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({
    secureStorage: () => ({ get: async () => null, set: async () => {}, remove: async () => {} }),
}))

test('the native app renews its session when it comes to the front, also with no answer', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no network')))
    onTestFinished(() => void vi.unstubAllGlobals())
    setActiveServer('https://home.example.com')
    const session = currentSession()
    if (session === null) throw new Error('no session')
    onTestFinished(() => session.close())
    const renew = vi.spyOn(session.auth, 'renewNow').mockRejectedValue(new TypeError('no network'))
    const debug = vi.spyOn(log, 'debug')
    onTestFinished(followForeground())

    appState.change('inactive')
    appState.change('background')
    expect(renew).not.toHaveBeenCalled()
    appState.change('active')
    expect(renew).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(debug).toHaveBeenCalled())
})
