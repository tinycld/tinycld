import type { UpdateState } from '@ferrobase/client/updates'
import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'

export interface UpdateNotice {
    text: string
    action: 'restart' | 'try-again' | null
    /** The app works, so the user can close the notice. */
    canClose: boolean
    /** The server waits for its operator, so the notice of the connection must not name another cause. */
    isSyncRefused: boolean
}

interface NoticeOptions {
    /** The refusal whose notice the user closed. */
    closedReason?: string | null
    /** The app asks the server which version it wants, after the server refused this one. */
    isChecking?: boolean
}

const PLAIN = { action: null, canClose: false, isSyncRefused: false } as const

// The app keeps no records on the device, so after a start its lists are empty
const NO_DATA = 'the app cannot load or save your data.'

/** The first check still runs. */
const RUNNING_CODES = ['E_UPDATES_GATE', 'E_UPDATES_NOT_CHECKED']

/**
 * What the user must know about the updates of the native app, or null while the app works. `isStale` is true after the
 * server refused the version that runs: the app has no data until the server accepts it.
 */
export function updateNotice(
    state: UpdateState | null,
    isStale: boolean,
    { closedReason = null, isChecking = false }: NoticeOptions = {}
): UpdateNotice | null {
    if (state === null || state.status === 'disabled') return null
    if (state.status === 'staged') {
        const loss = isStale ? ` Until you restart, ${NO_DATA}` : ''
        return { ...PLAIN, text: `A new version is ready.${loss}`, action: 'restart' }
    }
    if (state.status === 'refused' && ['bad_update', 'update_app'].includes(state.reason)) {
        const isSyncRefused = state.stale === true
        if (isStale || isSyncRefused) {
            return { ...PLAIN, text: `${state.message} Until then, ${NO_DATA}`, isSyncRefused }
        }
        if (state.reason === closedReason) return null
        return { ...PLAIN, text: state.message, canClose: true }
    }
    return isStale ? staleNotice(state, isChecking) : null
}

function staleNotice(state: UpdateState, isChecking: boolean): UpdateNotice {
    const isFirstCheck = state.status === 'offline' && RUNNING_CODES.includes(state.code)
    // During a check the state is the one from before it, so it does not say why the server refused the app
    if (isChecking || isFirstCheck) {
        const text = `The server has another version of the app. Until this device has it, ${NO_DATA}`
        return { ...PLAIN, text }
    }
    if (state.status === 'current') {
        const text = `The server does not accept this app at the moment. Until it does, ${NO_DATA}`
        return { ...PLAIN, text, action: 'try-again' }
    }
    const text = `The app did not get the version that the server needs. Until it has that version, ${NO_DATA}`
    return { ...PLAIN, text, action: 'try-again' }
}

/** What the notice of the connection shows beside the one of the updates. A device with no network stays offline. */
export const connectionBeside = (
    state: ConnectionIndicatorState,
    notice: UpdateNotice | null
): ConnectionIndicatorState => (notice?.isSyncRefused && state !== 'offline' ? 'hidden' : state)
