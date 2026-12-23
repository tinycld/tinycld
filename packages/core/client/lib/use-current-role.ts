import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'

/**
 * The role of the signed-in user, live. It works only below `DataProvider`; a screen above the sign-in has nobody with a
 * role.
 */
export function useCurrentRole() {
    const users = useFerrobaseCollection({ collection: ferrobaseSchema.users })
    const { data, isReady } = useMyLiveQuery(
        (q, { userId }) => q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
        { queryKey: ['current-role'] }
    )
    const role = data?.[0]?.role ?? null
    const isAdmin = role === 'owner' || role === 'admin'
    return {
        role,
        /** False while `role` is null only because it loads. A guard that redirects must wait for it. */
        isReady,
        isOwner: role === 'owner',
        /** Also true for an owner. */
        isAdmin,
        isMember: role === 'member',
        isGuest: role === 'guest',
        canManageOrg: isAdmin,
        canManageMembers: isAdmin,
    }
}
