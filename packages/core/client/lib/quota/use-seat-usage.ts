import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useQuery } from '@tanstack/react-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'

const SEAT_LIMIT_KEY = ['core', 'seat-limit']

/**
 * The seats of the organization. `limit` is 0 with no limit, and also while it is not known. `used` is live. It is null
 * while it is not known: during the load, and when the users cannot be read.
 *
 * Use it only on a screen of an owner or an admin. Another role reads the role and the state only of the own account,
 * so `used` is then 1 at most and `isAtLimit` is wrong. It works only below `DataProvider`.
 *
 *     const { used, limit, isAtLimit } = useSeatUsage()
 */
export function useSeatUsage() {
    const users = useUsers()
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const { data: accounts, isReady } = useLiveQuery({
        queryKey: ['seat-accounts'],
        query: query =>
            query
                .from({ user: users })
                .where(({ user }) => eq(user.deleted, false))
                .select(({ user }) => ({
                    id: user.id,
                    role: user.role,
                    disabled: user.disabled,
                    deleted: user.deleted,
                })),
    })
    const { data: seats } = useQuery({
        queryKey: SEAT_LIMIT_KEY,
        queryFn: () => connection.call('core.seatLimit', null),
    })
    const used = isReady && accounts ? accounts.filter(usesSeat).length : null
    const limit = seats?.limit ?? 0
    return { used, limit, isAtLimit: limit > 0 && used !== null && used >= limit }
}
