import { expect, test, vi } from 'vitest'
import { onAppHide } from './on-app-hide'

const listeners = vi.hoisted(() => new Set<(state: string) => void>())
vi.mock('react-native', () => ({
    AppState: {
        addEventListener: (_event: string, listener: (state: string) => void) => {
            listeners.add(listener)
            return { remove: () => listeners.delete(listener) }
        },
    },
}))
const moveApp = (state: string) => {
    for (const listener of listeners) listener(state)
}

test('the native app tells when it leaves the front, and not when it comes back', () => {
    const hidden = vi.fn()
    const stop = onAppHide(hidden)
    moveApp('inactive')
    moveApp('background')
    expect(hidden).toHaveBeenCalledTimes(2)
    moveApp('active')
    expect(hidden).toHaveBeenCalledTimes(2)
    stop()
    moveApp('background')
    expect(hidden).toHaveBeenCalledTimes(2)
})
