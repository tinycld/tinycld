import type { UpdateState } from '@ferrobase/client/updates'
import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'

export interface UpdateNotice {
    text: string
    /** The notice has the button "Restart". */
    canRestart: boolean
    /** The server waits for its operator, so the notice of the connection must not name another cause. */
    isSyncRefused: boolean
}

const plain = (text: string): UpdateNotice => ({ text, canRestart: false, isSyncRefused: false })

/**
 * What the user must know about the updates of the native app, or null while the app works. `isStale` is true after the
 * server refused the version that runs: nothing syncs until the app has another version.
 */
export function updateNotice(state: UpdateState | null, isStale: boolean): UpdateNotice | null {
    if (state === null || state.status === 'disabled') return null
    if (state.status === 'staged') {
        return { text: 'A new version is ready.', canRestart: true, isSyncRefused: false }
    }
    if (state.status === 'refused' && state.stale) {
        // The app keeps no records on the device, so after a start its lists are empty
        const text = `${state.message} Until then, the app cannot load or save your data.`
        return { text, canRestart: false, isSyncRefused: true }
    }
    if (state.status === 'refused' && ['bad_update', 'update_app'].includes(state.reason)) {
        return plain(state.message)
    }
    if (!isStale) return null
    return plain(
        'The server has another version of the app. Until this device has it, the app cannot load or save your data.'
    )
}

/** What the notice of the connection shows beside the one of the updates. A device with no network stays offline. */
export const connectionBeside = (
    state: ConnectionIndicatorState,
    notice: UpdateNotice | null
): ConnectionIndicatorState => (notice?.isSyncRefused && state !== 'offline' ? 'hidden' : state)
