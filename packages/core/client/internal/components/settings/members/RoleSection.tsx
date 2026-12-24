import {
    MemberSection,
    SectionText,
    UnavailableReason,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { useMemberAccount } from '@tinycld/core/client/internal/lib/members/use-member-account'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import {
    isRole,
    ROLE_DESCRIPTIONS,
    ROLE_LABELS,
    ROLE_ORDER,
    type Role,
} from '@tinycld/core/shared/lib/roles'
import { useState } from 'react'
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
    const { isDisabled, accessibilityHint } = useServerActionState({
        isDisabled: changeRole.isPending,
    })
    // The role stays after the close: on a phone, the dialog still shows it while it slides out
    const [asked, setAsked] = useState<{ role: Role; isOpen: boolean } | null>(null)
    const close = () => setAsked(current => current && { ...current, isOpen: false })
    // Another manager made the question useless. Without this, it comes back when the role is possible again.
    if (asked?.isOpen && !roles.includes(asked.role)) close()
    if (!isRole(role)) return null
    if (roles.length === 0) {
        return (
            <MemberSection title="Role">
                <RoleText role={role} />
                <Reason text={reason} />
            </MemberSection>
        )
    }
    const choose = (option: Role) => {
        // The server ends an open invite, so the person would have a link that does not work. A null is a state that is
        // not known, so there can be an invite.
        if (member.state === 'invited' || member.state === null) {
            setAsked({ role: option, isOpen: true })
        } else {
            changeRole.mutate(option)
        }
    }
    // The mark is on the role of the live row: it moves only when the server took the change
    const options = ROLE_ORDER.filter(other => other === role || roles.includes(other)).map(
        option => (
            <RoleOption
                key={option}
                role={option}
                isChosen={option === role}
                isDisabled={isDisabled}
                hint={accessibilityHint}
                onChoose={() => choose(option)}
            />
        )
    )
    return (
        <MemberSection title="Role">
            <UnavailableReason text={accessibilityHint} testID="role-unavailable" />
            <View accessibilityRole="radiogroup" accessibilityLabel="Role" className="gap-1">
                {options}
            </View>
            <InvitedRoleDialog
                name={memberName(member)}
                role={asked?.role ?? role}
                isInvited={member.state === 'invited'}
                isOpen={asked?.isOpen === true}
                isSubmitting={changeRole.isPending}
                onClose={close}
                // Also after a failure, which shows a message of its own
                onConfirm={() => asked && changeRole.mutate(asked.role, { onSettled: close })}
            />
        </MemberSection>
    )
}

interface InvitedRoleDialogProps {
    name: string
    role: Role
    /** False when it is not known. */
    isInvited: boolean
    isOpen: boolean
    isSubmitting: boolean
    onClose: () => void
    onConfirm: () => void
}

function InvitedRoleDialog({ name, role, isInvited, ...dialog }: InvitedRoleDialogProps) {
    const effect = isInvited
        ? 'The invite link that was sent stops at once. After the change, make a new link and send it.'
        : 'If this person did not join yet, the invite link that was sent stops at once. Then make a new link and send it.'
    return (
        <ConfirmDialog
            {...dialog}
            title="Change the role"
            message={`The new role of ${name} is ${ROLE_LABELS[role]}. ${effect}`}
            confirmLabel="Change role"
        />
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
    /** Why a change is not possible now. */
    hint: string | undefined
    onChoose: () => void
}

function RoleOption({ role, isChosen, isDisabled, hint, onChoose }: RoleOptionProps) {
    const touchTarget = useTouchTarget()
    const choose = () => {
        if (!isChosen) onChoose()
    }
    return (
        <Pressable
            testID={`role-option-${role}`}
            {...choiceA11y('radio', isChosen, isDisabled)}
            accessibilityLabel={ROLE_LABELS[role]}
            accessibilityHint={hint ?? ROLE_DESCRIPTIONS[role]}
            disabled={isDisabled}
            onPress={choose}
            className={`flex-row items-start gap-3 rounded-lg border p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget} ${isDisabled ? 'opacity-60' : ''} ${isChosen ? 'border-primary bg-surface' : 'border-border'}`}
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
