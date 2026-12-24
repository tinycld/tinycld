import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { useNotificationGroups } from '@tinycld/core/client/internal/lib/notify/use-notification-groups'
import { useNotificationPreferences } from '@tinycld/core/client/internal/lib/notify/use-notification-preferences'
import type { NotificationTypeInfo } from '@tinycld/core/client/lib/notify/notification-types'
import { Switch } from '@tinycld/core/client/ui/switch'
import { Text, View } from 'react-native'

/** Which notifications the signed-in user gets, on each device. */
export function NotificationsScreen() {
    return (
        <CoreSettingsScreen
            id="account-notifications"
            title="Notifications"
            help="core:notifications"
        >
            <NotificationSwitches />
        </CoreSettingsScreen>
    )
}

function NotificationSwitches() {
    const { groups, ...types } = useNotificationGroups()
    const { offTypes, setTypeOn, ...switches } = useNotificationPreferences()
    if (!types.isReady || !switches.isReady) {
        const retry = () => {
            if (types.isError) void types.retry()
            if (switches.isError) void switches.retry()
        }
        return (
            <LoadingOrFailure
                testID="notification-types-failure"
                text="The notification settings did not load."
                isError={types.isError || switches.isError}
                onRetry={retry}
            />
        )
    }
    return groups.map(group => (
        <SettingsGroup key={group.package} title={group.label}>
            {group.types.map(info => (
                <TypeSwitch
                    key={info.type}
                    info={info}
                    isOn={!offTypes.has(info.type)}
                    onChange={isOn => setTypeOn(info.type, isOn)}
                />
            ))}
        </SettingsGroup>
    ))
}

interface TypeSwitchProps {
    info: NotificationTypeInfo
    isOn: boolean
    onChange: (isOn: boolean) => void
}

function TypeSwitch({ info: { type, label, description }, isOn, onChange }: TypeSwitchProps) {
    return (
        <View className="min-h-11 flex-row items-center gap-4 px-4 py-3">
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{label}</Text>
                <Description text={description} />
            </View>
            <Switch
                testID={`notification-type-${type}`}
                accessibilityLabel={label}
                accessibilityHint={description}
                value={isOn}
                onValueChange={onChange}
            />
        </View>
    )
}

function Description({ text }: { text?: string }) {
    if (!text) return null
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}
