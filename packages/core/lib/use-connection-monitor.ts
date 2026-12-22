import { startConnectionMonitor } from '@tinycld/core/lib/connection-monitor'
import { currentDb, subscribeDb } from '@tinycld/core/lib/data'
import { watchNetwork } from '@tinycld/core/lib/network-status'
import { probeServer } from '@tinycld/core/lib/server-address'
import { useConnectivityStore } from '@tinycld/core/lib/stores/connectivity-store'
import { useEffect, useSyncExternalStore } from 'react'

const PROBE_TIMEOUT_MS = 3_000

/** Watches the network, and the connection of the signed-in user. The root layout uses it one time. */
export function useConnectionMonitor(): void {
    const db = useSyncExternalStore(subscribeDb, currentDb, currentDb)

    useEffect(() => watchNetwork(useConnectivityStore.getState().setOnline), [])

    useEffect(() => {
        if (db === null) return
        return startConnectionMonitor({
            status: () => db.connection.status(),
            probe: () => probeServer(db.url, PROBE_TIMEOUT_MS),
        })
    }, [db])
}
