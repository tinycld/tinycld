import { hasPageBehind } from '@tinycld/core/client/internal/lib/has-page-behind'
import { useNavigationContainerRef } from 'one'
import { useCallback, useSyncExternalStore } from 'react'

/** `hasPageBehind` of the page that is on the screen now. */
export function useHasPageBehind(): boolean {
    const navigation = useNavigationContainerRef()
    const subscribe = useCallback(
        (onChange: () => void) => {
            const stopReady = navigation.addListener('ready', onChange)
            const stopState = navigation.addListener('state', onChange)
            return () => {
                stopReady()
                stopState()
            }
        },
        [navigation]
    )
    const read = () => navigation.isReady() && hasPageBehind(navigation.getRootState())
    return useSyncExternalStore(subscribe, read, read)
}
