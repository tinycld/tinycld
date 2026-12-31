import { useGroupsOfMember } from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { MemberSection } from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { Text, View } from 'react-native'

/** Only to read: Settings → Groups changes who is in a group. */
export function MemberGroupsSection({ userId }: { userId: string }) {
    const { groups, isError, retry } = useGroupsOfMember(userId)
    // No section says "in no group", so a failed load must show one
    if (groups.length === 0 && !isError) return null
    const chips = groups.map(({ id, name }) => (
        <View
            key={id}
            testID={`member-group-${name}`}
            className="max-w-full rounded-full bg-secondary px-2.5 py-1"
        >
            <Text className="text-sm text-secondary-foreground">{name}</Text>
        </View>
    ))
    return (
        <MemberSection title="Groups">
            <LoadFailure
                testID="member-groups-failure"
                text="The groups of this person did not load."
                isVisible={isError}
                onRetry={retry}
            />
            <View className="flex-row flex-wrap gap-1.5">{chips}</View>
        </MemberSection>
    )
}
