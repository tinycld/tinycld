import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ServerSettingsForm } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsForm'
import { useServerSettings } from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings'
import type {
    FormCheck,
    FormValues,
    ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { useRefreshOperator } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useFocusEffect } from 'one'
import { Text, View } from 'react-native'

interface ServerSettingsGroupProps {
    title: string
    /** What the user must know before a change. */
    lead: string
    name: string
    fields: readonly ServerField[]
    check?: FormCheck
    neededSecrets?: (values: FormValues) => readonly string[]
}

/** A group of a settings screen with inputs for some settings of the server. */
export function ServerSettingsGroup({
    title,
    lead,
    name,
    fields,
    check,
    neededSecrets,
}: ServerSettingsGroupProps) {
    const { entries, readAt, isError, retry } = useServerSettings()
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and another device can change a value
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    if (entries === undefined) {
        return (
            <LoadingOrFailure
                testID={`${name}-failure`}
                what="page"
                isError={isError}
                onRetry={retry}
            />
        )
    }
    return (
        <SettingsGroup title={title}>
            <View className="p-4">
                <Text className="mb-3 text-sm text-muted-foreground">{lead}</Text>
                <ServerSettingsForm
                    name={name}
                    fields={fields}
                    check={check}
                    neededSecrets={neededSecrets}
                    entries={entries}
                    readAt={readAt}
                />
            </View>
        </SettingsGroup>
    )
}
