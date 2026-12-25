import type { MemberDrawerPanelProps } from '@tinycld/core/client/lib/members/member-panel'
import { Text, View } from 'react-native'

export default function MemberPart({ userId }: MemberDrawerPanelProps) {
    return (
        <View testID="filestub-member-part" className="gap-2">
            <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
                Widgets of this person
            </Text>
            <Text className="text-sm text-muted-foreground">{`Person ${userId}`}</Text>
        </View>
    )
}
