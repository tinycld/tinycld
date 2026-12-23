import {
    MemberSection,
    SectionText,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { useMemberAccount } from '@tinycld/core/client/internal/lib/members/use-member-account'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import {
    isRole,
    ROLE_DESCRIPTIONS,
    ROLE_LABELS,
    ROLE_ORDER,
    type Role,
} from '@tinycld/core/shared/lib/roles'
import { Pressable, Text, View } from 'react-native'

interface RoleSectionProps {
    member: Member
    /** The roles that the manager can give to the member. */
    roles: Role[]
    /** Why the manager can give no role. */
    reason: string | null
}

export function RoleSection({ member, roles, reason }: RoleSectionProps) {
    const { id, role } = member
    const { changeRole } = useMemberAccount(id)
    const { isDisabled } = useServerActionState({ isDisabled: changeRole.isPending })
    if (!isRole(role)) return null
    if (roles.length === 0) {
        return (
            <MemberSection title="Role">
                <RoleText role={role} />
                <Reason text={reason} />
            </MemberSection>
        )
    }
    // The mark is on the role of the live row: it moves only when the server took the change
    const options = ROLE_ORDER.filter(other => other === role || roles.includes(other)).map(
        option => (
            <RoleOption
                key={option}
                role={option}
                isChosen={option === role}
                isDisabled={isDisabled}
                onChoose={() => changeRole.mutate(option)}
            />
        )
    )
    return (
        <MemberSection title="Role">
            <View accessibilityRole="radiogroup" accessibilityLabel="Role" className="gap-1">
                {options}
            </View>
        </MemberSection>
    )
}

function RoleText({ role }: { role: Role }) {
    return (
        <View className="gap-0.5">
            <Text className="text-base text-foreground">{ROLE_LABELS[role]}</Text>
            <SectionText>{ROLE_DESCRIPTIONS[role]}</SectionText>
        </View>
    )
}

function Reason({ text }: { text: string | null }) {
    if (text === null) return null
    return (
        <Text testID="member-no-actions" className="text-sm text-foreground">
            {text}
        </Text>
    )
}

interface RoleOptionProps {
    role: Role
    isChosen: boolean
    isDisabled: boolean
    onChoose: () => void
}

function RoleOption({ role, isChosen, isDisabled, onChoose }: RoleOptionProps) {
    const touchTarget = useTouchTarget()
    const choose = () => {
        if (!isChosen) onChoose()
    }
    return (
        <Pressable
            testID={`role-option-${role}`}
            {...choiceA11y('radio', isChosen, isDisabled)}
            accessibilityLabel={ROLE_LABELS[role]}
            accessibilityHint={ROLE_DESCRIPTIONS[role]}
            disabled={isDisabled}
            onPress={choose}
            className={`flex-row items-start gap-3 rounded-lg border p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget} ${isChosen ? 'border-primary bg-surface' : 'border-border'}`}
        >
            <Dot isChosen={isChosen} />
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-medium text-foreground">{ROLE_LABELS[role]}</Text>
                <Text className="text-sm text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</Text>
            </View>
        </Pressable>
    )
}

function Dot({ isChosen }: { isChosen: boolean }) {
    const inner = isChosen ? <View className="size-2.5 rounded-full bg-primary" /> : null
    return (
        <View
            className={`size-5 items-center justify-center rounded-full border-2 ${isChosen ? 'border-primary' : 'border-border'}`}
        >
            {inner}
        </View>
    )
}
