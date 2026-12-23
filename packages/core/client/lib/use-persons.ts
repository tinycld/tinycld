import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PERSONS_KEY, watchPersons } from '@tinycld/core/client/internal/lib/watch-persons'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { useCallback, useEffect } from 'react'

/** `email` is null for a person with no email, and for each person when the signed-in user is a guest. */
export type Person = Rpc['core.persons']['result'][number]

const NOBODY: Person[] = []

/**
 * The persons that a picker offers: each user who is not disabled or deleted, with the email. A member cannot read the
 * email and the state of another user in `users`, so a list from that collection is not enough.
 *
 * The list is read again a short time after each change of a user. When `isError` is true, show it with `retry`:
 * `persons` is then empty or old. An organization with more than about 8,000 persons gets an error, because the answer
 * is too large. The hook works only below `DataProvider`.
 *
 *     const { persons, isReady, isError, retry } = usePersons()
 */
export function usePersons() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const queryClient = useQueryClient()
    const { data, isError, refetch } = useQuery({
        queryKey: PERSONS_KEY,
        queryFn: () => connection.call('core.persons', null),
    })
    // The answer of a function is not live
    useEffect(() => watchPersons(connection, queryClient), [connection, queryClient])

    const retry = useCallback(() => void refetch(), [refetch])
    return { persons: data ?? NOBODY, isReady: data !== undefined, isError, retry }
}
