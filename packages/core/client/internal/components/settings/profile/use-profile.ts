import { eq } from '@tanstack/db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/** The row of the signed-in user, live. The session has only the name and the email. */
export function useProfile() {
    const users = useUsers()
    const { data, isReady, isLoadingError, isCrashed, collection } = useMyLiveQuery(
        (q, { userId }) => q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
        { queryKey: ['profile'] }
    )
    const retry = () => {
        reloadQuery(users, collection).catch(error => logFailure('core.profile', error))
    }
    return { profile: data?.[0], isReady, isError: isLoadingError || isCrashed, retry }
}

export type Profile = NonNullable<ReturnType<typeof useProfile>['profile']>
