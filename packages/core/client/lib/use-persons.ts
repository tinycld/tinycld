import type { Connection } from '@ferrobase/client'
import { useFerrobase, useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { useLiveQuery } from '@tanstack/react-db'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { useCallback, useEffect } from 'react'

/** `email` is null for a person with no email, and for each person when the signed-in user is a guest. */
export type Person = Rpc['core.persons']['result'][number]

const PERSONS = ['core', 'persons']
const NOBODY: Person[] = []

/**
 * The persons that a picker offers: each user who is not disabled or deleted, with the email. A member cannot read the
 * email and the state of another user in `users`, so a list from that collection is not enough.
 *
 * The list is read again after each change of a user. When `isError` is true, show it with `retry`: `persons` is then
 * empty or old. The hook works only below `DataProvider`.
 *
 *     const { persons, isReady, isError, retry } = usePersons()
 */
export function usePersons() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const queryClient = useQueryClient()
    const users = useFerrobaseCollection({ collection: ferrobaseSchema.users })
    const { collection: changes, isReady: isWatching } = useLiveQuery({
        queryKey: ['persons-changes'],
        query: q => q.from({ user: users }),
    })

    const { data, isError, refetch } = useQuery({
        queryKey: PERSONS,
        queryFn: () => connection.call('core.persons', null),
        // A change between the answer and the start of the watch would be lost. A call also fails before the socket is
        // open.
        enabled: isWatching,
    })

    // The answer of a function is not live
    useEffect(() => {
        if (!isWatching || !changes) return
        const subscription = changes.subscribeChanges(() => {
            void queryClient.invalidateQueries({ queryKey: PERSONS })
        })
        return () => subscription.unsubscribe()
    }, [changes, isWatching, queryClient])

    const retry = useCallback(() => void refetch(), [refetch])
    return { persons: data ?? NOBODY, isReady: data !== undefined, isError, retry }
}
