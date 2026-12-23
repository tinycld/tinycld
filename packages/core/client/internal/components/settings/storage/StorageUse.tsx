import {
    DisabledMark,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    type UserUse,
    useTotalUse,
    useUseByUser,
} from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { isOverLimit, storageText } from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { Text, View } from 'react-native'

/** The bytes of the organization. */
export function TotalUse() {
    const { bytes, isReady, isError } = useTotalUse()
    if (isError) return <ListMessage text="The total did not load." />
    if (!isReady) return null
    return (
        <View testID="storage-total" className="gap-0.5 px-4 py-3">
            <Text className="text-base text-foreground">{storageText(bytes)}</Text>
            <Text className="text-sm text-muted-foreground">
                This includes shared data and the data of deleted users.
            </Text>
        </View>
    )
}

/** Each user, with the largest use first. `limit` is in bytes, and 0 is "no limit". */
export function UseByUser({ limit }: { limit: number }) {
    const { users, isReady, isError } = useUseByUser()
    if (isError) return <ListMessage text="The users did not load." />
    if (!isReady) return null
    const rows = users.map((user, index) => (
        <UserRow
            key={user.id}
            user={user}
            isOver={isOverLimit(user.bytes, limit)}
            isFirst={index === 0}
        />
    ))
    return <View>{rows}</View>
}

interface UserRowProps {
    user: UserUse
    isOver: boolean
    isFirst: boolean
}

function UserRow({ user, isOver, isFirst }: UserRowProps) {
    const { name, email, bytes, disabled: isDisabled = false } = user
    const title = name || email || 'Unknown person'
    const subtitle = name ? email : null
    return (
        <View
            testID={`storage-user-${email}`}
            className={`min-h-14 flex-row items-center gap-3 px-4 py-2 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {title}
                </Text>
                <Subtitle text={subtitle} />
            </View>
            <DisabledMark isVisible={isDisabled} />
            <View className="shrink-0 items-end">
                <Text className={`text-base ${isOver ? 'text-danger' : 'text-foreground'}`}>
                    {storageText(bytes)}
                </Text>
                <OverLimitMark isVisible={isOver} />
            </View>
        </View>
    )
}

function Subtitle({ text }: { text: string | null | undefined }) {
    if (!text) return null
    return (
        <Text className="text-sm text-muted-foreground" numberOfLines={1}>
            {text}
        </Text>
    )
}

/** The color alone does not tell it to each person. */
function OverLimitMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-danger">Over the limit</Text>
}
