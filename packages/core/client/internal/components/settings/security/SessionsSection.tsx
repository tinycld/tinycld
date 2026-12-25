import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { SignOutEverywhere } from '@tinycld/core/client/internal/components/settings/security/SignOutEverywhere'
import { deviceName } from '@tinycld/core/client/internal/components/settings/security/security-format'
import {
    type SignedInDevice,
    useRefreshSecurity,
    useSessions,
} from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

const END_SESSION = 'settings.security.end-session'

const isGone = (error: unknown) => error instanceof SignInError && error.code === 'not_found'

const labelOf = ({ isImpersonation, userAgent }: SignedInDevice) =>
    isImpersonation ? 'An administrator, as you' : deviceName(userAgent)

function useSignOutDevice(onEnded: () => void) {
    const accountStep = useAccountStep()
    const refresh = useRefreshSecurity()
    return useMutation({
        mutationKey: [END_SESSION],
        mutationFn: async (id: string) => {
            try {
                await accountStep(auth => auth.endSession(id))
            } catch (error) {
                // It ended meanwhile, which is what the user wants
                if (!isGone(error)) throw error
            }
            await refresh()
        },
        onSuccess: onEnded,
        onError: showRefusal(END_SESSION, {}),
    })
}

/** Each session of the account. The own one ends with "Sign out" of the user menu. */
export function SessionsSection() {
    const { data: devices, isError, refetch } = useSessions()
    const list = useRef<ViewInstance>(null)
    const focusList = () => {
        // The button that had the focus is gone with its row
        if (list.current) moveFocus(list.current)
    }
    const rows = (devices ?? []).map((device, index) => (
        <DeviceRow key={device.id} device={device} isFirst={index === 0} onSignedOut={focusList} />
    ))
    return (
        <SettingsGroup title="Signed-in devices">
            <View
                ref={list}
                // Native drops a plain view, and the cursor of a screen reader needs one
                collapsable={false}
                tabIndex={-1}
                accessibilityLabel="Signed-in devices"
                className="web:outline-none"
            >
                {rows}
            </View>
            <LoadFailure
                testID="sessions-failure"
                what="value"
                isVisible={isError}
                onRetry={() => void refetch()}
            />
            <SignOutEverywhere />
        </SettingsGroup>
    )
}

interface DeviceRowProps {
    device: SignedInDevice
    isFirst: boolean
    onSignedOut: () => void
}

function DeviceRow({ device, isFirst, onSignedOut }: DeviceRowProps) {
    // In the row, so that two devices can sign out at the same time
    const signOut = useSignOutDevice(onSignedOut)
    const label = labelOf(device)
    const line = isFirst ? '' : 'border-t border-border'
    return (
        <View
            testID="session-row"
            className={`min-h-16 flex-row items-center gap-3 px-4 py-2 ${line}`}
        >
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{label}</Text>
                <Text className="text-sm text-muted-foreground">
                    {device.isCurrent
                        ? 'This device'
                        : `Last used ${formatTimeAgo(device.lastUsedAt)}`}
                </Text>
            </View>
            <SignOutButton
                isVisible={!device.isCurrent}
                isBusy={signOut.isPending}
                name={label}
                onPress={() => {
                    // The button stays enabled, because a browser takes the focus from a disabled one
                    if (!signOut.isPending) signOut.mutate(device.id)
                }}
            />
        </View>
    )
}

interface SignOutButtonProps {
    isVisible: boolean
    isBusy: boolean
    name: string
    onPress: () => void
}

function SignOutButton({ isVisible, isBusy, name, onPress }: SignOutButtonProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    const label = isBusy ? 'Signing out…' : 'Sign out'
    return (
        <ServerActionButton
            variant="outline"
            size="sm"
            className={touchTarget}
            accessibilityLabel={`${label} ${name}`}
            onPress={onPress}
        >
            <ButtonText>{label}</ButtonText>
        </ServerActionButton>
    )
}
