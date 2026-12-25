import { setTapsReady } from '@tinycld/core/client/internal/lib/notify/taps-in-app'
import { useNavigationContainerRef } from 'one'
import { useCallback, useEffect, useSyncExternalStore } from 'react'

/** For the root layout: opens the page of a notification of the phone. On web it does nothing. */
export function NotificationTaps() {
    const container = useNavigationContainerRef()
    const onReady = useCallback(
        (listener: () => void) => container.addListener('ready', listener),
        [container]
    )
    const isReady = useSyncExternalStore(onReady, container.isReady, () => false)
    useEffect(() => {
        if (isReady) setTapsReady()
    }, [isReady])
    return null
}
