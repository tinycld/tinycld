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
    /** The app asks for the first time which version the server wants, after the server refused this one. */
    isFirstCheck?: boolean
}

const PLAIN = { action: null, canClose: false, isSyncRefused: false } as const

// The app keeps no records on the device, so after a start its lists are empty
const NO_DATA = 'the app cannot load or save your data.'

/** The check at the start of the app still runs. */
const RUNNING_CODES = ['E_UPDATES_GATE', 'E_UPDATES_NOT_CHECKED']

/**
 * What the user must know about the updates of the native app, or null while the app works. `isStale` is true after the
 * server refused the version that runs: the app has no data until the server accepts it.
 */
export function updateNotice(
    state: UpdateState | null,
    isStale: boolean,
    { closedReason = null, isFirstCheck = false }: NoticeOptions = {}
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
    return isStale ? staleNotice(state, isFirstCheck) : null
}

function staleNotice(state: UpdateState, isFirstCheck: boolean): UpdateNotice {
    const isStartCheck = state.status === 'offline' && RUNNING_CODES.includes(state.code)
    // Until the first check ends, the state is the one from before the refusal, so it does not say why the server
    // refused the app. During a later check it is the last result, and the notice stays as it is: each other text would
    // take the button away, and a screen reader would read it each time.
    if (isFirstCheck || isStartCheck) {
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
