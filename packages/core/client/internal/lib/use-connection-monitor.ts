import { startAppUpdates } from '@tinycld/core/client/internal/lib/app-updates'
import { startConnectionMonitor } from '@tinycld/core/client/internal/lib/connection-monitor'
import { followForeground } from '@tinycld/core/client/internal/lib/follow-foreground'
import { watchNetwork } from '@tinycld/core/client/internal/lib/network-status'
import { renewSessionNow } from '@tinycld/core/client/internal/lib/renew-session'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { probeServer } from '@tinycld/core/client/lib/server-address'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { useEffect, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'

const PROBE_TIMEOUT_MS = 3_000

/**
 * Watches the network, the connection of the signed-in user, and the updates of the native app. The root layout uses it
 * one time.
 */
export function useConnectionMonitor(): void {
    const db = useSyncExternalStore(subscribeDb, currentDb, currentDb)

    useEffect(() => watchNetwork(useConnectivityStore.getState().setOnline), [])
    useEffect(followForeground, [])
    useEffect(startAppUpdates, [])

    useEffect(() => {
        if (db === null) return
        return startConnectionMonitor({
            status: () => db.connection.status(),
            probe: () => probeServer(db.url, PROBE_TIMEOUT_MS),
            // On web it is the visibility of the page. `inactive` of iOS is a short time with the app on the screen.
            isActive: () => AppState.currentState !== 'background',
            // Neither platform has an event for a server that restarted
            onServerBack: () => {
                db.connection.reconnectNow()
                if (Platform.OS !== 'web') renewSessionNow(db.auth)
            },
        })
    }, [db])
}
