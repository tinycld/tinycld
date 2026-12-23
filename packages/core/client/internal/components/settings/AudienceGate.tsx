import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { audienceOf, mayOpen } from '@tinycld/core/client/internal/lib/settings-audience'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

/** Mounts the content of a settings screen only for a role that the id of the screen permits. */
export function AudienceGate({ id, children }: { id: string; children: ReactNode }) {
    const { role, isReady, isError, retry } = useCurrentRole()
    const audience = audienceOf(id)
    if (mayOpen(audience, role)) return children
    if (isError) {
        return <LoadFailure testID="settings-role-failure" what="page" isVisible onRetry={retry} />
    }
    // A role that still loads is no refusal
    if (!isReady) return null
    const message =
        audience === 'system'
            ? 'Only the owner can change this.'
            : 'Only an owner or admin can change this.'
    return (
        <View className="items-center p-5">
            <Text className="text-base text-muted-foreground">{message}</Text>
        </View>
    )
}
