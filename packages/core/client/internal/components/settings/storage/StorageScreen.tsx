import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { LimitForm } from '@tinycld/core/client/internal/components/settings/storage/LimitForm'
import {
    TotalUse,
    UseByUser,
} from '@tinycld/core/client/internal/components/settings/storage/StorageUse'
import { useStorageLimit } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { ScrollView, View } from 'react-native'

export function StorageScreen() {
    return (
        <CoreSettingsScreen id="storage" title="Storage" help="core:storage">
            <ScrollView contentContainerClassName="p-4" keyboardShouldPersistTaps="handled">
                <View className="w-full max-w-[640px] self-center">
                    <StorageSettings />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}

function StorageSettings() {
    const { limit, rowId, isInvalid, isReady, isError } = useStorageLimit()
    if (isError) return <ListMessage text="The storage settings did not load." />
    if (!isReady) return null
    return (
        <View className="gap-6">
            <SettingsGroup title="Limit for each user">
                <LimitForm limit={limit} rowId={rowId} isInvalid={isInvalid} />
            </SettingsGroup>
            <SettingsGroup title="Used by the organization">
                <TotalUse />
            </SettingsGroup>
            <SettingsGroup title="Used by each user">
                <UseByUser limit={limit} />
            </SettingsGroup>
        </View>
    )
}
