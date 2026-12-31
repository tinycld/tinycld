import { expect, test, vi } from 'vitest'
import { followPageAway } from './follow-page-away'

const app = vi.hoisted(() => ({
    currentState: 'active',
    listeners: new Set<(state: string) => void>(),
}))
vi.mock('react-native', () => ({
    AppState: {
        get currentState() {
            return app.currentState
        },
        addEventListener: (_event: string, listener: (state: string) => void) => {
            app.listeners.add(listener)
            return { remove: () => app.listeners.delete(listener) }
        },
    },
}))
const moveApp = (state: string) => {
    for (const listener of app.listeners) listener(state)
}

test('the app is away in the background, and not while it is only inactive', () => {
    const seen: boolean[] = []
    const stop = followPageAway(isAway => seen.push(isAway))
    moveApp('inactive')
    moveApp('background')
    moveApp('inactive')
    moveApp('active')
    expect(seen).toEqual([true, false])
    stop()
    moveApp('background')
    expect(seen).toEqual([true, false])
})

test('a follower that starts in the background learns it at once', () => {
    app.currentState = 'background'
    const seen: boolean[] = []
    followPageAway(isAway => seen.push(isAway))()
    expect(seen).toEqual([true])
})
