import type { Connection } from '@ferrobase/client'
import type { QueryClient } from '@tanstack/react-query'
import { readAfterSignals } from '@tinycld/core/client/internal/lib/read-after-signals'
import { watchUsers } from '@tinycld/core/client/internal/lib/watch-users'

export const PERSONS_KEY = ['core', 'persons']

/** Signals that come in this time give one call: an import changes many users in a short time. */
const COLLECT_MS = 300

function startWatch(connection: Pick<Connection, 'channel'>, queryClient: QueryClient) {
    const filters = { queryKey: PERSONS_KEY, type: 'active' } as const

    async function settle() {
        const running = queryClient.getQueryState(PERSONS_KEY)
        if (running?.fetchStatus !== 'fetching') return
        // A call that failed can wait seconds for its next try
        if (running.fetchFailureCount > 0) await queryClient.cancelQueries(filters)
        else await queryClient.refetchQueries(filters, { cancelRefetch: false })
    }

    const { signal, stop } = readAfterSignals({
        async inTurn(work) {
            await settle()
            await work()
        },
        read: () => queryClient.refetchQueries(filters),
        collectMs: COLLECT_MS,
    })
    const close = watchUsers(connection, { onChange: signal, logName: 'core.persons.watch' })
    return () => {
        stop()
        close()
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
