import { AppState } from 'react-native'

/**
 * Says when the app goes to the background, and when it comes back. `inactive` of iOS is a short time with the app on
 * the screen, so it changes nothing. The result ends it.
 */
export function followPageAway(listener: (isAway: boolean) => void): () => void {
    if (AppState.currentState === 'background') listener(true)
    const changes = AppState.addEventListener('change', state => {
        if (state !== 'inactive') listener(state === 'background')
    })
    return () => changes.remove()
}
