import type { GroupMemberRemovalNoticeProps } from '@tinycld/core/client/lib/groups/removal-notice'
import { Text, View } from 'react-native'

export default function RemovalPart({ groupId, userId }: GroupMemberRemovalNoticeProps) {
    const who = userId === null ? 'all members' : `person ${userId}`
    return (
        <View testID="filestub-removal-part" className="gap-1">
            <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
                Widgets that are lost
            </Text>
            <Text className="text-sm text-muted-foreground">{`Group ${groupId}, ${who}`}</Text>
        </View>
    )
}
