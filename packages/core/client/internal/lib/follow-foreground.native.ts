import { focusManager } from '@tanstack/react-query'
import { renewSessionNow } from '@tinycld/core/client/internal/lib/renew-session'
import { AppState } from 'react-native'

/**
 * Tells React Query when the app comes to the front. It then asks again for each old answer on the screen, and for each
 * one that failed. The session and the live connection also try again at once. A device has no event for a network that
 * came back. The result ends it.
 */
export function followForeground(): () => void {
    // `inactive` of iOS is a short time with the app on the screen
    const follow = (state: typeof AppState.currentState) =>
        focusManager.setFocused(state !== 'background')
    // With no first value, the first event of any state is a change for React Query, and it asks again
    follow(AppState.currentState)
    const listener = AppState.addEventListener('change', state => {
        follow(state)
        if (state === 'active') renewSessionNow()
    })
    return () => listener.remove()
}
