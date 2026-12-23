import { eq } from '@tanstack/db'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/** The row of the signed-in user, live. The session has only the name and the email. */
export function useProfile() {
    const users = useUsers()
    const { data, isReady, isLoadingError, isCrashed } = useMyLiveQuery(
        (q, { userId }) => q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
        { queryKey: ['profile'] }
    )
    return { profile: data?.[0], isReady, isError: isLoadingError || isCrashed }
}

export type Profile = NonNullable<ReturnType<typeof useProfile>['profile']>
