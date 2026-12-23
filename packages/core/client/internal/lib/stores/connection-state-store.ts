import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'
import { create } from '@tinycld/core/client/lib/store'

interface ConnectionStateStore {
    /** What the connection notice shows. Only `connection-monitor.ts` writes it. */
    state: ConnectionIndicatorState
    /** The dialog with the options, which the notice opens. */
    isOptionsOpen: boolean
    openOptions: () => void
    closeOptions: () => void
}

export const useConnectionStateStore = create<ConnectionStateStore>()(set => ({
    state: 'hidden',
    isOptionsOpen: false,
    openOptions: () => set({ isOptionsOpen: true }),
    closeOptions: () => set({ isOptionsOpen: false }),
}))
