import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useShownUser } from '@tinycld/core/client/internal/lib/use-shown-user'

/** The signed-in user. The session knows only the name and the email, also while the row loads. */
export function CurrentUserAvatar({ size }: { size: number }) {
    const { avatar } = useShownUser()
    return <Avatar user={avatar} size={size} testID="current-user-avatar" />
}
