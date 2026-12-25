import { AppState } from 'react-native'

/** Calls `listener` each time that the app comes to the front, also after a visit to the settings of the phone. */
export function onAppFront(listener: () => void): () => void {
    const changes = AppState.addEventListener('change', state => {
        if (state === 'active') listener()
    })
    return () => changes.remove()
}
