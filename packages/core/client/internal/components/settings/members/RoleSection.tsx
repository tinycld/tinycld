import {
    MemberSection,
    SectionText,
    UnavailableReason,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { useMemberAccount } from '@tinycld/core/client/internal/lib/members/use-member-account'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import {
    isRole,
    ROLE_DESCRIPTIONS,
    ROLE_LABELS,
    ROLE_ORDER,
    type Role,
} from '@tinycld/core/shared/lib/roles'
import { useState } from 'react'
import { Text, View } from 'react-native'

const GUEST_LINKS_NOTE = 'The share links of this person do not work while the person is a guest.'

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
    const touchTarget = useTouchTarget()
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
    // A null is a state that is not known, so there can be an invite
    const canBeInvited = member.state === 'invited' || member.state === null
    const choose = (option: Role) => {
        // The server ends an open invite, so the person would have a link that does not work. A guest leaves all
        // groups, and another role does not bring them back.
        if (canBeInvited || option === 'guest') {
            setAsked({ role: option, isOpen: true })
        } else {
            changeRole.mutate(option)
        }
    }
    // The mark is on the role of the live row: it moves only when the server took the change
    const options = ROLE_ORDER.filter(other => other === role || roles.includes(other)).map(
        option => {
            const isChosen = option === role
            // What the change takes away, so only before it
            const note = option === 'guest' && !isChosen ? GUEST_LINKS_NOTE : null
            const description = ROLE_DESCRIPTIONS[option]
            return {
                value: option,
                label: ROLE_LABELS[option],
                hint: accessibilityHint ?? [description, note].filter(Boolean).join(' '),
                testID: `role-option-${option}`,
                // The option goes to the edge of the drawer, which would cut a ring around it
                className: `flex-row items-start gap-3 rounded-lg border p-3 web:focus-visible:ring-inset ${touchTarget} ${isDisabled ? 'opacity-60' : ''} ${isChosen ? 'border-primary bg-surface' : 'border-border'}`,
                content: <RoleOption role={option} isChosen={isChosen} note={note} />,
            }
        }
    )
    return (
        <MemberSection title="Role">
            <UnavailableReason text={accessibilityHint} testID="role-unavailable" />
            <ChoiceGroup
                label="Role"
                options={options}
                value={role}
                onChoose={choose}
                // Each choice saves at once: on the way to another role, the person would have the access of this one
                arrowKeys="move"
                isDisabled={isDisabled}
                className="gap-1"
            />
            <RoleDialog
                name={memberName(member)}
                role={asked?.role ?? role}
                isInvited={member.state === 'invited'}
                canBeInvited={canBeInvited}
                isOpen={asked?.isOpen === true}
                isSubmitting={changeRole.isPending}
                onClose={close}
                // Also after a failure, which shows a message of its own
                onConfirm={() => asked && changeRole.mutate(asked.role, { onSettled: close })}
            />
        </MemberSection>
    )
}

const LEAVES_GROUPS = 'A guest is in no group, so this person leaves all groups.'

interface RoleDialogProps {
    name: string
    role: Role
    /** False when it is not known. */
    isInvited: boolean
    /** True when there is an invite, or when it is not known. */
    canBeInvited: boolean
    isOpen: boolean
    isSubmitting: boolean
    onClose: () => void
    onConfirm: () => void
}

/** What the change does to a link that was sent. */
function linkEffect(isInvited: boolean, canBeInvited: boolean) {
    if (isInvited) {
        return 'The invite link that was sent stops at once. After the change, make a new link and send it.'
    }
    if (!canBeInvited) return null
    return 'If this person did not join yet, the invite link that was sent stops at once. Then make a new link and send it.'
}

function RoleDialog({ name, role, isInvited, canBeInvited, ...dialog }: RoleDialogProps) {
    const message = [
        `The new role of ${name} is ${ROLE_LABELS[role]}.`,
        role === 'guest' ? LEAVES_GROUPS : null,
        linkEffect(isInvited, canBeInvited),
    ]
    return (
        <ConfirmDialog
            {...dialog}
            title="Change the role"
            message={message.filter(Boolean).join(' ')}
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
    note: string | null
}

function RoleOption({ role, isChosen, note }: RoleOptionProps) {
    return (
        <>
            <Dot isChosen={isChosen} />
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-medium text-foreground">{ROLE_LABELS[role]}</Text>
                <Text className="text-sm text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</Text>
                <RoleNote text={note} />
            </View>
        </>
    )
}

function RoleNote({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="text-sm text-muted-foreground">{text}</Text>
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
