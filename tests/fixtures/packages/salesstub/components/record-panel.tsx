import { Text, View } from 'react-native'

// The record that a row of "Stub sales by time" opens. The panel screen of the package shows it on its own. The report
// screen shows it beside the report when core has the slot for record panels, which also names its title there.
export default function RecordPanel({ segments }: { segments: string[] }) {
    return (
        <View testID="stub-record-panel" className="flex-1 bg-background p-4">
            <Text testID="stub-record-panel-body" className="text-base text-foreground">
                {segments.join('/')}
            </Text>
        </View>
    )
}
