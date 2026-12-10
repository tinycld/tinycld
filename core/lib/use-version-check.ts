import { checkVersion } from '@tinycld/core/lib/check-version'
import { useVersionStore } from '@tinycld/core/lib/stores/version-store'
import { useEffect } from 'react'
import { Platform } from 'react-native'

const POLL_INTERVAL_MS = 60 * 60 * 1000

export function useVersionCheck() {
    const setNewVersionAvailable = useVersionStore(s => s.setNewVersionAvailable)

    useEffect(() => {
        // A web context with no document (unit tests) has nothing to poll for.
        if (Platform.OS !== 'web' || typeof document === 'undefined') return
        const bootReleaseId = process.env.EXPO_PUBLIC_RELEASE_ID
        if (!bootReleaseId) return

        const run = () =>
            checkVersion({
                bootReleaseId,
                setNewVersionAvailable,
            })

        const interval = setInterval(run, POLL_INTERVAL_MS)

        const onVisible = () => {
            if (document.visibilityState === 'visible') run()
        }
        document.addEventListener('visibilitychange', onVisible)

        return () => {
            clearInterval(interval)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [setNewVersionAvailable])
}
