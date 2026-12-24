import {
    applyUpdate,
    checkAfterStale,
    checkUpdates,
    connectUpdates,
    disconnectUpdates,
    setUpdatesLog,
    startGate,
    subscribe,
    type UpdateState,
    updateState,
    watchForeground,
} from '@ferrobase/client/updates'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { hostOf } from '@tinycld/core/client/internal/lib/server-origin'
import { startStaleRecovery } from '@tinycld/core/client/internal/lib/stale-recovery'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import { log } from '@tinycld/core/client/lib/logger'
import {
    getResolvedAddress,
    subscribeResolvedAddress,
} from '@tinycld/core/client/lib/server-address'

const CONTEXT = 'core.updates'

/** The servers of this run, with no port. A line can come after the switch to the next one. */
const hosts = new Set<string>()

/** A message of the system can name a host with no protocol before it. */
function withoutAddress(line: string): string {
    let text = line.replace(/https?:\/\/\S+/g, '[address]')
    for (const host of hosts) {
        const name = host.replace(/[^\w-]/g, '\\$&')
        text = text.replace(new RegExp(`${name}(:\\d+)?`, 'gi'), '[address]')
    }
    return text
}

// The lines are for a developer. `debug` makes no report of them, but a later report has them, so they name no server.
setUpdatesLog(line => log.debug(CONTEXT, withoutAddress(line)))

/** The message of the error can name the server, so a report has only its code. */
function logFailure(error: unknown): void {
    const code = (error as { code?: unknown } | null)?.code
    log.error(CONTEXT, new Error('the updates of the app failed'), { code })
}

/** Starts the update that is ready. The app begins again, so what a form has and did not save is lost. */
export const restartIntoUpdate = applyUpdate

/**
 * Loads the app again with the build that the server has now, when the user asks for it. The check can start the update
 * itself. With no new version the app does not start again: it would have the same version after it.
 */
export async function loadAppAgain(): Promise<void> {
    try {
        const state = await checkUpdates()
        if (state.status === 'staged') return await applyUpdate()
    } catch (error) {
        logFailure(error)
    }
    showErrorNotice({
        title: 'The new version is not here yet',
        body: 'Wait a few minutes, then try again.',
        operation: CONTEXT,
    })
}

let recovery: ReturnType<typeof startStaleRecovery> | null = null

/** Asks for the update again after the server refused this version of the app. It ends with the answer. */
export const tryUpdateAgain = async (): Promise<void> => recovery?.tryNow()

/**
 * Asks the current server for the version of the app that it wants, at the start, after a switch, when the app comes to
 * the front, and when the server refuses the version that runs. The result ends it.
 */
export function startAppUpdates(): () => void {
    const logged = new Set<string>()
    let connected: string | null = null
    // The module did not store the address of the server, so its results can be of the server before
    let isOldServer = false
    // The count of the calls of the module: only the last one may show its result
    let runs = 0
    let disconnecting: Promise<void> | null = null
    let stopWatching: (() => void) | undefined
    let isStopped = false

    function show(state: UpdateState): void {
        useUpdateStateStore.setState({ state })
        if (state.status === 'refused') logRefusal(state.reason)
        if (state.status === 'current') recovery?.reopen()
    }

    function forget(): void {
        logged.clear()
        useUpdateStateStore.setState({ state: null, closedReason: null })
    }

    function logRefusal(reason: string): void {
        if (logged.has(reason)) return
        logged.add(reason)
        // A server with no native app is no failure
        const write = reason === 'no_update' ? log.info : log.warn
        write(CONTEXT, 'an update of the app was refused', { reason })
    }

    /** Shows the last state of the module, unless another server came after `run`. */
    function showLast(run: number): void {
        if (!isStopped && run === runs && !isOldServer) show(updateState())
    }

    async function open(server: string): Promise<void> {
        const run = runs
        isOldServer = false
        try {
            await connectUpdates({ server, allowPunycode: true })
        } catch (error) {
            if (!isStopped && run === runs) {
                isOldServer = true
                logFailure(error)
            }
            throw error
        }
    }

    function connect(server: string): void {
        runs += 1
        const run = runs
        connected = server
        hosts.add(hostOf(server).replace(/:\d+$/, ''))
        forget()
        // `open` logs its failure
        open(server).catch(() => {})
        // With no wait: the module starts an update at once only while the gate is open. It waits for the same check as
        // the call before, so its failure is in the log already.
        startGate().then(
            // Here too, because the module tells its listeners nothing when two servers give the same state. The state of
            // the module, not the result of the gate: a close of the connection during the check gives a newer one.
            () => showLast(run),
            () => {}
        )
        stopWatching ??= watchForeground()
    }

    function disconnect(): void {
        runs += 1
        connected = null
        forget()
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

    async function checkRefused(): Promise<UpdateState> {
        const run = runs
        if (isOldServer && connected !== null) await open(connected)
        try {
            const state = await checkAfterStale()
            showLast(run)
            return state
        } catch (error) {
            logFailure(error)
            throw error
        }
    }

    const stopListening = subscribe(state => {
        if (connected !== null && !isOldServer) show(state)
    })
    const stopFollowing = subscribeResolvedAddress(follow)
    if (getResolvedAddress() === null) disconnect()
    else follow()
    const ownRecovery = startStaleRecovery(checkRefused)
    recovery = ownRecovery

    return () => {
        isStopped = true
        ownRecovery.stop()
        if (recovery === ownRecovery) recovery = null
        stopFollowing()
        stopListening()
        stopWatching?.()
        forget()
    }
}
