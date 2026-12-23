import {
    applyUpdate,
    connectUpdates,
    disconnectUpdates,
    setUpdatesLog,
    startGate,
    subscribe,
    type UpdateState,
    updateState,
    watchForeground,
} from '@ferrobase/client/updates'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import { reopenStaleDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import {
    getResolvedAddress,
    subscribeResolvedAddress,
} from '@tinycld/core/client/lib/server-address'

const CONTEXT = 'core.updates'

const logFailure = (error: unknown) => log.error(CONTEXT, error)

// The lines are for a developer. `debug` makes no report of them, but a later report has them, so they name no server.
setUpdatesLog(line => log.debug(CONTEXT, line.replace(/https?:\/\/\S+/g, '[address]')))

/** Starts the update that is ready. The app begins again, so a text that is not saved is lost. */
export const restartIntoUpdate = applyUpdate

/**
 * Asks the current server for the version of the app that it wants, at the start, after a switch and when the app comes
 * to the front. The result ends it.
 */
export function startAppUpdates(): () => void {
    const setState = (state: UpdateState | null) => useUpdateStateStore.setState({ state })
    const logged = new Set<string>()
    let connected: string | null = null
    // The count of the calls of the module: only the last one may show its result
    let runs = 0
    let disconnecting: Promise<void> | null = null
    let stopWatching: (() => void) | undefined
    let isStopped = false

    function show(state: UpdateState): void {
        setState(state)
        if (state.status === 'refused') logRefusal(state.reason)
        // The server refused this version before, and now it names this version again
        if (state.status === 'current') reopenStaleDb()
    }

    function logRefusal(reason: string): void {
        if (logged.has(reason)) return
        logged.add(reason)
        // A server with no native app is no failure
        const write = reason === 'no_update' ? log.info : log.warn
        write(CONTEXT, 'an update of the app was refused', { reason })
    }

    function connect(server: string): void {
        runs += 1
        const run = runs
        const isCurrent = () => !isStopped && run === runs
        connected = server
        logged.clear()
        setState(null)
        connectUpdates({ server, allowPunycode: true }).catch(error => {
            if (isCurrent()) logFailure(error)
        })
        // With no wait: the module starts an update at once only while the gate is open. It waits for the same check as
        // the call before, so its failure is in the log already.
        startGate().then(
            // Here too, because the module tells its listeners nothing when two servers give the same state. The state of
            // the module, not the result of the gate: a close of the connection during the check gives a newer one.
            () => {
                if (isCurrent()) show(updateState())
            },
            () => {}
        )
        stopWatching ??= watchForeground()
    }

    function disconnect(): void {
        runs += 1
        connected = null
        setState(null)
        stopWatching?.()
        stopWatching = undefined
        // The module writes its state after its files, and that must not come after the state of a next server
        disconnecting = disconnectUpdates()
            .catch(logFailure)
            .finally(() => {
                disconnecting = null
                if (!isStopped) follow()
            })
    }

    function follow(): void {
        const server = getResolvedAddress()
        if (disconnecting !== null || server === connected) return
        if (server === null) disconnect()
        else connect(server)
    }

    const stopListening = subscribe(state => {
        if (connected !== null) show(state)
    })
    const stopFollowing = subscribeResolvedAddress(follow)
    if (getResolvedAddress() === null) disconnect()
    else follow()

    return () => {
        isStopped = true
        stopFollowing()
        stopListening()
        stopWatching?.()
        setState(null)
    }
}
