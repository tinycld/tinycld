import type { GroupDrawerPanelProps } from '@tinycld/core/client/lib/groups/group-panel'
import { Text, View } from 'react-native'

export default function GroupPart({ groupId }: GroupDrawerPanelProps) {
    return (
        <View testID="filestub-group-part" className="gap-2">
            <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
                Widgets of this group
            </Text>
            <Text className="text-sm text-muted-foreground">{`Group ${groupId}`}</Text>
        </View>
    )
}
