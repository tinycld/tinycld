// The operator functions of the server, for the screens that set how the server runs. None of their answers is a live
// row, so a screen reads again after each change.
import { createOperator, type Operator } from '@ferrobase/client/operator'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { useDb, useServerFetch } from '@tinycld/core/client/lib/data-context'
import { isRecord, isSessionEnd } from '@tinycld/core/client/lib/errors'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useCallback } from 'react'

const OPERATOR_KEY = 'core.operator'

/** One more try: then the page says that the value is absent, and the user has a button for the next one. */
const retry = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

/** One read of the operator functions, as the user of the screen. `name` names it for each screen that reads it. */
export function useOperatorRead<T>(
    name: string,
    read: (operator: Operator) => Promise<T>,
    { isEnabled = true }: { isEnabled?: boolean } = {}
) {
    const serverFetch = useServerFetch()
    const userId = useDb()?.userId
    return useQuery({
        queryKey: [OPERATOR_KEY, userId, name],
        queryFn: () => read(createOperator({ fetch: serverFetch })),
        enabled: isEnabled,
        retry,
    })
}

/** A read in pages, the newest first: `next` of a page is where the next one starts. */
export function useOperatorPages<T extends { next: string | null }>(
    name: string,
    read: (operator: Operator, before: string | undefined) => Promise<T>
) {
    const serverFetch = useServerFetch()
    const userId = useDb()?.userId
    return useInfiniteQuery({
        queryKey: [OPERATOR_KEY, userId, name],
        queryFn: ({ pageParam }) => read(createOperator({ fetch: serverFetch }), pageParam),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: page => page.next ?? undefined,
        retry,
    })
}

/** Reads each value of the operator functions again. */
export function useRefreshOperator() {
    const queryClient = useQueryClient()
    return useCallback(
        () => queryClient.invalidateQueries({ queryKey: [OPERATOR_KEY] }),
        [queryClient]
    )
}

/**
 * A change as the user of the screen. It can need a proof: run it in `withProof` of `useReauth`. Make one call of the
 * operator in `work`, as for `useAccountStep`.
 */
export function useOperatorWrite() {
    const accountStep = useAccountStep()
    return <T>(work: (operator: Operator) => Promise<T>) =>
        accountStep(auth => work(createOperator({ fetch: auth.fetch })))
}

/** While a superuser acts as a user, the app sends no request of that user to the server, and there is no group. */
async function readGroups(operator: Operator): Promise<readonly string[]> {
    try {
        return (await operator.me()).groups
    } catch (error) {
        if (isRecord(error) && (error.code === 'impersonating' || error.code === 'not_allowed')) {
            return []
        }
        throw error
    }
}

const NO_GROUPS: readonly string[] = []

/** The operator groups of the user. Only an owner or an admin can hold one, so no other user asks. */
export function useOperatorGroups() {
    const { role, isAdmin } = useCurrentRole()
    // The groups are of the role, which can change while the app is open
    const { data, isLoading, isError, refetch } = useOperatorRead(`me.${role}`, readGroups, {
        isEnabled: isAdmin,
    })
    return {
        groups: data ?? NO_GROUPS,
        isKnown: data !== undefined,
        /** A request is on its way, and there is no answer yet. False for a device with no network. */
        isLoading,
        isError,
        retry: () => void refetch(),
    }
}
