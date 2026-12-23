import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { AudienceGate } from '@tinycld/core/client/internal/components/settings/AudienceGate'
import { useLocalSearchParams } from 'one'
import { View } from 'react-native'
import { FormEditor } from './FormEditor'

/** The editor has its own header, so it is not in a `SettingsPage`. The id is that of the list of forms. */
export function FormEditorScreen() {
    const { formId } = useLocalSearchParams<{ formId: string }>()
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle pkg="Settings" title="Edit form" />
            <AudienceGate id="forms">
                <FormEditor formId={formId ?? ''} />
            </AudienceGate>
        </View>
    )
}
