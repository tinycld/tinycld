import { AppState } from 'react-native'

/**
 * Calls `listener` when the app leaves the front. Also at `inactive` of iOS, which the list of the open apps gives: the
 * user can close the app there, and `background` can come too late.
 */
export function onAppHide(listener: () => void): () => void {
    const changes = AppState.addEventListener('change', state => {
        if (state !== 'active') listener()
    })
    return () => changes.remove()
}
