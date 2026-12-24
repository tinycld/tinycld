import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'
import { create } from '@tinycld/core/client/lib/store'

interface ConnectionStateStore {
    /** What the connection notice shows. Only `connection-monitor.ts` writes it. */
    state: ConnectionIndicatorState
    /** The connection of this user was open one time, so a problem now is a loss and not a slow start. */
    hasConnected: boolean
    /** The server refused the version of the app that runs, and this connection never opens again. */
    isStale: boolean
    /** The dialog with the options, which the notice opens. */
    isOptionsOpen: boolean
    openOptions: () => void
    closeOptions: () => void
}

export const useConnectionStateStore = create<ConnectionStateStore>()(set => ({
    state: 'hidden',
    hasConnected: false,
    isStale: false,
    isOptionsOpen: false,
    openOptions: () => set({ isOptionsOpen: true }),
    closeOptions: () => set({ isOptionsOpen: false }),
}))
