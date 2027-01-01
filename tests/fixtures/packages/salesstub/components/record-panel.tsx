import { usePanelTitle } from '@tinycld/core/client/reports/hooks/use-panel-title'
import { Text, View } from 'react-native'

// The record that a row of "Stub sales by time" opens. The report screen shows it beside the report through the slot
// `core.reportPanels`, and names its title there. The panel screen of the package shows it on its own, where the title
// does nothing.
export default function RecordPanel({ segments }: { segments: string[] }) {
    usePanelTitle(`Stub record ${segments[0] ?? ''}`)
    return (
        <View testID="stub-record-panel" className="flex-1 bg-background p-4">
            <Text testID="stub-record-panel-body" className="text-base text-foreground">
                {segments.join('/')}
            </Text>
        </View>
    )
}
