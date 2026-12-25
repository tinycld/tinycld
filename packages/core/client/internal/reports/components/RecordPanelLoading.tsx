import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { View } from 'react-native'

export function RecordPanelLoading() {
    return (
        <View testID="report-record-panel-loading" className="flex-1">
            <LoadingState />
        </View>
    )
}
