import { useAuth } from '@tinycld/core/client/lib/auth'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/**
 * The signed-in user as the shell shows them, from their live row. The session gets a new name or email only with its next
 * token, up to 10 minutes later, so it is only for the time until the row loads.
 */
export function useShownUser() {
    const { user } = useAuth()
    const { record } = useRecord(useUsers(), user.id)
    // A row has no `email` for a reader who may not see it, and null for a user who has none
    const email = record?.email === undefined ? user.email : record.email
    return { name: record?.name ?? user.name, email, avatar: record ?? user }
}
