import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/** The signed-in user. The session knows only the name and the email, also while the row loads. */
export function CurrentUserAvatar({ size }: { size: number }) {
    const { user } = useAuth()
    const { record } = useRecord(useUsers(), user.id)
    return <Avatar user={record ?? user} size={size} testID="current-user-avatar" />
}
