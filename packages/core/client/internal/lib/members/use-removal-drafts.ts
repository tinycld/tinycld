import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'

/**
 * How many report drafts a removal of `userId` with no new owner deletes, counted at each open of a dialog. It is only
 * information, so it needs no fresh sign-in, and the removal does not wait for it: the server counts again.
 */
export function useRemovalDrafts(userId: string, isOpen: boolean) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const { data, isError, isFetching, refetch } = useQuery({
        queryKey: ['core', 'removal-drafts', userId],
        queryFn: () => connection.call('core.removalDrafts', { userId }),
        enabled: isOpen,
        staleTime: 0,
        gcTime: 0,
        // The dialog says at once that the count failed, and has a button to count again
        retry: false,
    })
    return {
        drafts: data?.drafts,
        // A later count that failed keeps the number of before, with no note
        isFailed: isError && !isFetching && data === undefined,
        countAgain: () => void refetch(),
    }
}

export type RemovalDrafts = ReturnType<typeof useRemovalDrafts>
