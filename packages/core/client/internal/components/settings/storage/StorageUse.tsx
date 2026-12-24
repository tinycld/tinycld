import { FlashList } from '@shopify/flash-list'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    DisabledMark,
    ListColumn,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { useTotalUse } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import {
    type UserUse,
    useUserPages,
} from '@tinycld/core/client/internal/components/settings/storage/use-user-pages'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { isOverLimit, storageText } from '@tinycld/core/shared/internal/lib/quota/storage-use'
import type { ReactElement } from 'react'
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

interface UseByUserProps {
    /** In bytes, and 0 is "no limit". */
    limit: number
    /** What is above the rows. It scrolls with them. */
    header: ReactElement
}

/** Each user, with the largest use first. The end of the list loads more of them. */
export function UseByUser({ limit, header }: UseByUserProps) {
    const list = useUserPages()
    const { users, hasMore, problem, loadMore } = list
    const last = users.length - 1
    // After a failure, only the button tries again: each scroll would start one more try
    const canLoad = hasMore && problem === null
    return (
        <FlashList<UserUse>
            testID="storage-list"
            data={users}
            extraData={limit}
            keyExtractor={({ id }) => id}
            renderItem={({ item, index }) => (
                <ListColumn>
                    <UserRow
                        user={item}
                        isOver={isOverLimit(item.bytes, limit)}
                        isFirst={index === 0}
                        isLast={index === last}
                    />
                </ListColumn>
            )}
            ListHeaderComponent={<ListColumn>{header}</ListColumn>}
            ListFooterComponent={<ListEnd list={list} />}
            onEndReached={canLoad ? () => void loadMore() : undefined}
            contentContainerStyle={{ padding: 16 }}
            // Else the list scrolls when a message comes into the header, and hides it
            maintainVisibleContentPosition={{ disabled: true }}
            // On a device, the first tap after the limit field would only close the keyboard
            keyboardShouldPersistTaps="handled"
        />
    )
}

const PROBLEM_TEXTS = {
    list: 'The users did not load.',
    next: 'More users did not load.',
    update: 'The list can be out of date, because the last update did not load.',
}

/**
 * What is below the rows: the wait, a failure, or the way to more users. The list loads more by itself at its end. The
 * button is for the case that it does not, for example after a failure that a later update repaired.
 */
function ListEnd({ list }: { list: ReturnType<typeof useUserPages> }) {
    const { users, isLoading, hasMore, problem, loadMore, retry } = list
    const touchTarget = useTouchTarget()
    if (problem === 'tooMany') {
        return (
            <ListMessage text="This organization has too many users for this list. The limit and the total above are correct." />
        )
    }
    if (isLoading && (hasMore || users.length === 0)) {
        return (
            <View testID="storage-loading" className="min-h-14">
                <LoadingState size="small" />
            </View>
        )
    }
    if (problem !== null) {
        return (
            <LoadFailure
                testID="storage-failure"
                text={PROBLEM_TEXTS[problem]}
                isVisible
                onRetry={retry}
            />
        )
    }
    if (!hasMore) return null
    return (
        <View className="min-h-14 items-center justify-center">
            <Button
                variant="outline"
                size="sm"
                className={touchTarget}
                onPress={() => void loadMore()}
            >
                <ButtonText>Show more</ButtonText>
            </Button>
        </View>
    )
}

interface UserRowProps {
    user: UserUse
    isOver: boolean
    isFirst: boolean
    isLast: boolean
}

function UserRow({ user, isOver, isFirst, isLast }: UserRowProps) {
    const { name, email, bytes, disabled } = user
    const title = name || email || 'Unknown person'
    const subtitle = name ? email : null
    const top = isFirst ? 'rounded-t-xl border-t' : 'border-t'
    const bottom = isLast ? 'rounded-b-xl border-b' : ''
    return (
        <View
            testID={`storage-user-${email}`}
            className={`min-h-14 flex-row items-center gap-3 border-x border-border bg-surface px-4 py-2 ${top} ${bottom}`}
        >
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {title}
                </Text>
                <Subtitle text={subtitle} />
            </View>
            <DisabledMark isVisible={disabled} />
            <View className="shrink-0 items-end">
                <Text className={`text-base ${isOver ? 'text-danger' : 'text-foreground'}`}>
                    {storageText(bytes)}
                </Text>
                <OverLimitMark isVisible={isOver} />
            </View>
        </View>
    )
}

function Subtitle({ text }: { text: string | null }) {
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
