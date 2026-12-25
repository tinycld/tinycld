import { useParams } from 'one'
import { View } from 'react-native'
import RecordPanel from '../../components/record-panel'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** The screen of the record: a row press opens it on a narrow window. */
export default function StubPanelScreen() {
    const { id = '' } = useParams<{ id: string }>()
    return (
        <View testID="stub-panel-screen" className="flex-1 bg-background">
            <RecordPanel segments={[id]} />
        </View>
    )
}
