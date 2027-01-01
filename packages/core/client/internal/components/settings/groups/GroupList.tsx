import type { Group } from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    useMemberCount,
    useMemberCounts,
} from '@tinycld/core/client/internal/lib/groups/use-member-count'
import { memberLabel } from '@tinycld/core/client/lib/groups/use-group-summary'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

interface GroupListProps {
    groups: Group[]
    isReady: boolean
    isError: boolean
    onRetry: () => void
    onOpen: (groupId: string) => void
    /** Gets the row `openedId`, while that row is there. */
    openedRow: Ref<ViewInstance>
    openedId: string | undefined
}

export function GroupList(props: GroupListProps) {
    const { groups, isReady, isError, onRetry, onOpen, openedRow, openedId } = props
    if (isError) {
        return (
            <LoadFailure
                testID="groups-failure"
                text="The groups did not load."
                isVisible
                onRetry={onRetry}
            />
        )
    }
    if (!isReady) return null
    if (groups.length === 0) {
        return (
            <ListMessage text="No groups yet. With a group, you share with many persons at once." />
        )
    }
    const rows = groups.map((group, index) => (
        <GroupRow
            key={group.id}
            ref={group.id === openedId ? openedRow : undefined}
            group={group}
            isFirst={index === 0}
            onOpen={() => onOpen(group.id)}
        />
    ))
    return (
        <View className="gap-3">
            <CountsFailure />
            <View className="overflow-hidden rounded-xl border border-border bg-surface">
                {rows}
            </View>
        </View>
    )
}

function CountsFailure() {
    const { hasFailed } = useMemberCounts()
    if (!hasFailed) return null
    return (
        <Text testID="group-counts-failure" className="text-sm text-muted-foreground">
            The numbers of members did not load. This occurs when more than 1,000 groups have
            members.
        </Text>
    )
}

interface GroupRowProps {
    ref: Ref<ViewInstance> | undefined
    group: Group
    isFirst: boolean
    onOpen: () => void
}

function GroupRow({ ref, group, isFirst, onOpen }: GroupRowProps) {
    const mutedColor = useThemeColor('muted-foreground')
    const { id, name, description } = group
    const count = useMemberCount(id)
    const detail = [memberLabel(count), description].filter(Boolean).join(' · ')
    return (
        <Pressable
            ref={ref}
            testID={`group-row-${name}`}
            accessibilityRole="button"
            onPress={onOpen}
            className={`min-h-14 flex-row items-center gap-3 px-4 py-2 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring ${isFirst ? '' : 'border-t border-border'}`}
        >
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{name}</Text>
                <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                    {detail}
                </Text>
            </View>
            <ChevronRight size={16} color={mutedColor} />
        </Pressable>
    )
}
