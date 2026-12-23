import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { isRole, ROLE_LABELS } from '@tinycld/core/shared/lib/roles'
import { Text, View } from 'react-native'

// The text has the color of all text: a colored one is too pale on these backgrounds
const STATES = {
    invited: { label: 'Invited', color: 'bg-warning-soft' },
    disabled: { label: 'Disabled', color: 'bg-danger-soft' },
} as const

/** "Invited" or "Disabled". Nothing for an active member, and nothing while the state is not known. */
export function StateBadge({ state }: Pick<Member, 'state'>) {
    if (state !== 'invited' && state !== 'disabled') return null
    const { label, color } = STATES[state]
    return (
        <View className={`rounded-full px-2 py-0.5 ${color}`}>
            <Text className="text-xs font-medium text-foreground">{label}</Text>
        </View>
    )
}

export const roleLabel = ({ role }: Pick<Member, 'role'>) => (isRole(role) ? ROLE_LABELS[role] : '')
