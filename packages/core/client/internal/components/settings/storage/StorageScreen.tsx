import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    GroupTitle,
    SettingsGroup,
} from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { LimitForm } from '@tinycld/core/client/internal/components/settings/storage/LimitForm'
import {
    TotalUse,
    UseByUser,
} from '@tinycld/core/client/internal/components/settings/storage/StorageUse'
import { useStorageLimit } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { View } from 'react-native'

export function StorageScreen() {
    return (
        <CoreSettingsScreen id="storage" title="Storage" help="core:storage" isVirtualList>
            <StorageSettings />
        </CoreSettingsScreen>
    )
}

function StorageSettings() {
    const { limit, rowId, isInvalid, isReady, isError } = useStorageLimit()
    if (isError) return <ListMessage text="The storage settings did not load." />
    if (!isReady) return null
    const header = (
        <View className="gap-6 pb-2">
            <SettingsGroup title="Limit for each user">
                <LimitForm limit={limit} rowId={rowId} isInvalid={isInvalid} />
            </SettingsGroup>
            <SettingsGroup title="Used by the organization">
                <TotalUse />
            </SettingsGroup>
            <GroupTitle title="Used by each user" />
        </View>
    )
    return (
        <View className="flex-1">
            <UseByUser limit={limit} header={header} />
        </View>
    )
}
