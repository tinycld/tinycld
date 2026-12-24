import { eq } from '@tanstack/db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/**
 * The role of the signed-in user, live. It works only below `DataProvider`; a screen above the sign-in has nobody with a
 * role.
 */
export function useCurrentRole() {
    const users = useUsers()
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useMyLiveQuery(
        (q, { userId }) => q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
        { queryKey: ['current-role'] }
    )
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(users, query)
        } catch (error) {
            logFailure('core.current-role', error)
        }
    }
    const role = data?.[0]?.role ?? null
    const isAdmin = role === 'owner' || role === 'admin'
    return {
        role,
        /** False while `role` is null only because it loads. A guard that redirects must wait for it. */
        isReady,
        /** The read of the role failed, so a wait for it can have no end. */
        isError: isLoadingError || isCrashed,
        /** Reads the role again after a failure. */
        retry,
        isOwner: role === 'owner',
        /** Also true for an owner. */
        isAdmin,
        isMember: role === 'member',
        isGuest: role === 'guest',
        /** The user also manages the server: a few settings are for this person only. An owner can be none. */
        isSuperuser: data?.[0]?.superuser === true,
        canManageOrg: isAdmin,
        canManageMembers: isAdmin,
    }
}
