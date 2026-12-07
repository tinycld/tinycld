import { SectionCard } from '@tinycld/core/components/settings/SectionCard'
import {
    isNotificationTypeEnabled,
    type NotificationGroup,
    notificationGroups,
} from '@tinycld/core/lib/notification-groups'
import { packageNotificationSettings } from '@tinycld/core/lib/packages/derive-components'
import { usePackages } from '@tinycld/core/lib/packages/use-packages'
import { useNotificationPreferences } from '@tinycld/core/lib/use-notification-preferences'
import { usePushSubscription } from '@tinycld/core/lib/use-push-subscription'
import { useServerActionState } from '@tinycld/core/lib/use-writes-available'
import { Switch } from '@tinycld/core/ui/switch'
import { Suspense, useMemo } from 'react'
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native'

export function NotificationsSection() {
    const { isSupported, isConfigured, isSubscribed, subscribe, unsubscribe, isPending } =
        usePushSubscription()

    const handlePushToggle = () => {
        if (isSubscribed) {
            unsubscribe()
        } else {
            subscribe()
        }
    }

    return (
        <View className="gap-3">
            <PushToggle
                isSupported={Platform.OS === 'web' && isSupported}
                isConfigured={isConfigured}
                isNative={Platform.OS !== 'web'}
                isSubscribed={isSubscribed}
                isPending={isPending}
                onToggle={handlePushToggle}
            />
            <NotificationTypeToggles />
        </View>
    )
}

function PushToggle({
    isSupported,
    isConfigured,
    isNative,
    isSubscribed,
    isPending,
    onToggle,
}: {
    isSupported: boolean
    isConfigured: boolean
    isNative: boolean
    isSubscribed: boolean
    isPending: boolean
    onToggle: () => void
}) {
    const writeState = useServerActionState({ isDisabled: isPending })

    if (isNative) {
        return (
            <SectionCard>
                <Text className="text-foreground text-base">
                    Push notifications are managed by your device settings.
                </Text>
            </SectionCard>
        )
    }

    if (!isSupported) {
        return (
            <SectionCard>
                <Text className="text-muted-foreground text-[13px]">
                    Your browser does not support push notifications.
                </Text>
            </SectionCard>
        )
    }

    // Supported by the browser but the server has no VAPID keypair. Say so
    // rather than showing a switch that can only fail.
    if (!isConfigured) {
        return (
            <SectionCard>
                <Text className="text-muted-foreground text-[13px]">
                    Push notifications are not set up on this server. An administrator can enable
                    them under Settings → System → Web Push.
                </Text>
            </SectionCard>
        )
    }

    return (
        <SectionCard>
            <Pressable
                onPress={onToggle}
                disabled={writeState.isDisabled}
                accessibilityHint={writeState.accessibilityHint}
            >
                <View className="flex-row items-center gap-3">
                    <View className="flex-1 gap-0.5">
                        <Text className="text-foreground text-base font-semibold">
                            Browser Push Notifications
                        </Text>
                        <Text className="text-muted-foreground text-[13px]">
                            Receive calendar reminders even when the browser tab is closed.
                        </Text>
                    </View>
                    {isPending ? (
                        <ActivityIndicator size="small" />
                    ) : (
                        <Switch
                            value={isSubscribed}
                            onValueChange={onToggle}
                            disabled={writeState.isDisabled}
                        />
                    )}
                </View>
            </Pressable>
        </SectionCard>
    )
}

// Core's own notification types. A package's types come from its manifest
// (`notificationTypes`, see notificationGroups); core lists none of them.
//
// Not here on purpose: core.backup.failed, core.restore.failed and
// core.backup.unrestored. They warn administrators that data may be lost, so
// they get no switch.
const CORE_NOTIF_GROUPS: NotificationGroup[] = [
    {
        label: 'General',
        types: [
            { type: 'org_invite', label: 'Organization invites' },
            { type: 'comment_mention', label: 'Mentions in document comments' },
            { type: 'automation', label: 'Notifications from your rules' },
            { type: 'automation_disabled', label: 'Rules turned off after repeated failures' },
            { type: 'core.backup.succeeded', label: 'Backups completed (administrators)' },
            { type: 'core.restore.succeeded', label: 'Restores completed (administrators)' },
            {
                type: 'core.web_form.delivery_failed',
                label: 'Web form delivery failures (administrators)',
            },
        ],
    },
]

function useNotificationGroups() {
    const packages = usePackages()
    return useMemo(() => notificationGroups(packages, CORE_NOTIF_GROUPS), [packages])
}

function NotificationTypeToggles() {
    const { prefs, setTypeEnabled } = useNotificationPreferences()
    const groups = useNotificationGroups()

    return (
        <SectionCard>
            <View className="gap-4">
                {groups.map(group => (
                    <View key={group.label} className="gap-1.5">
                        <Text
                            className="text-muted-foreground text-[13px] font-semibold uppercase"
                            style={{ letterSpacing: 0.5 }}
                        >
                            {group.label}
                        </Text>
                        {group.types.map(type => (
                            <NotifTypeRow
                                key={type.type}
                                type={type.type}
                                label={type.label}
                                enabled={isNotificationTypeEnabled(prefs, type.type)}
                                onToggle={val => setTypeEnabled(type.type, val)}
                            />
                        ))}
                    </View>
                ))}
            </View>
        </SectionCard>
    )
}

function NotifTypeRow({
    type,
    label,
    enabled,
    onToggle,
}: {
    type: string
    label: string
    enabled: boolean
    onToggle: (val: boolean) => void
}) {
    return (
        <View testID={`notification-type-${type}`}>
            <View className="flex-row items-center justify-between py-1.5">
                <Text className="text-foreground text-[15px]">{label}</Text>
                <Switch value={enabled} onValueChange={onToggle} />
            </View>
            <TypeSettings type={type} isVisible={enabled} />
        </View>
    )
}

// The settings a package hangs under one of its types (manifest
// notificationTypes[].settings), shown while the type is on.
function TypeSettings({ type, isVisible }: { type: string; isVisible: boolean }) {
    const Settings = packageNotificationSettings[type]
    if (!isVisible || !Settings) return null
    return (
        <Suspense fallback={null}>
            <Settings />
        </Suspense>
    )
}
