import type { Connection } from '@ferrobase/client'
import type { QueryClient } from '@tanstack/react-query'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'

export const PERSONS_KEY = ['core', 'persons']

/** Signals that come in this time give one call: an import changes many users in a short time. */
const COLLECT_MS = 300

function startWatch(connection: Pick<Connection, 'channel'>, queryClient: QueryClient) {
    const filters = { queryKey: PERSONS_KEY, type: 'active' } as const
    let timer: ReturnType<typeof setTimeout> | undefined
    let isReading = false
    let isOld = false
    let isStopped = false

    async function read() {
        const running = queryClient.getQueryState(PERSONS_KEY)
        if (running?.fetchStatus === 'fetching') {
            // Its answer can be older than the signal, so one more call comes after it. A call that failed can wait
            // seconds for its next try.
            if (running.fetchFailureCount > 0) await queryClient.cancelQueries(filters)
            else await queryClient.refetchQueries(filters, { cancelRefetch: false })
            // A picker that opened since then has its own watch
            if (isStopped) return
        }
        isOld = false
        await queryClient.refetchQueries(filters)
    }

    function schedule() {
        if (timer !== undefined || isReading || isStopped) return
        timer = setTimeout(async () => {
            timer = undefined
            isReading = true
            await read()
            isReading = false
            if (isOld) schedule()
        }, COLLECT_MS)
    }

    function signal() {
        isOld = true
        schedule()
    }

    const channel = connection.channel('core.personsChanged', null, {
        onMessage: signal,
        onGap: signal,
        // A signal before the start of the subscription, or while the socket was down, is lost
        onReady: signal,
        onClose(error) {
            // The list still loads, and is read again when a picker opens
            if (!isSessionEnd(error)) {
                log.warn('core.persons.watch', 'the subscription ended', { code: error.code })
            }
        },
    })
    return () => {
        isStopped = true
        clearTimeout(timer)
        channel.close()
    }
}

const watches = new WeakMap<QueryClient, { pickers: number; stop: () => void }>()

/** Reads the persons again after a change of a user, until the result is called. All pickers share one subscription. */
export function watchPersons(
    connection: Pick<Connection, 'channel'>,
    queryClient: QueryClient
): () => void {
    const watch = watches.get(queryClient) ?? {
        pickers: 0,
        stop: startWatch(connection, queryClient),
    }
    watches.set(queryClient, watch)
    watch.pickers += 1
    return () => {
        watch.pickers -= 1
        if (watch.pickers > 0) return
        watches.delete(queryClient)
        watch.stop()
    }
}
