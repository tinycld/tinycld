import { Avatar } from '@tinycld/core/client/components/Avatar'
import { InviteLinkPanel } from '@tinycld/core/client/components/members/InviteLinkPanel'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import {
    roleLabel,
    StateBadge,
} from '@tinycld/core/client/internal/components/settings/members/MemberBadges'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerCloseButton,
    DrawerContent,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { isRole, outranks, ROLE_DESCRIPTIONS } from '@tinycld/core/shared/lib/roles'
import { X } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface MemberDrawerProps {
    /** The drawer is open while there is a member. */
    member: Member | undefined
    onClose: () => void
}

export function MemberDrawer({ member, onClose }: MemberDrawerProps) {
    return (
        <Drawer isOpen={member !== undefined} onClose={onClose} anchor="right">
            <DrawerBackdrop />
            <OpenedMember key={member?.id} member={member} />
        </Drawer>
    )
}

function OpenedMember({ member }: { member: Member | undefined }) {
    if (member === undefined) return null
    return (
        <DrawerContent aria-label={memberName(member)}>
            <MemberHeader member={member} />
            <DrawerBody className="flex-1" keyboardShouldPersistTaps="handled">
                <View className="gap-6">
                    <RoleSection member={member} />
                    <InviteSection member={member} />
                </View>
            </DrawerBody>
        </DrawerContent>
    )
}

function MemberHeader({ member }: { member: Member }) {
    const mutedColor = useThemeColor('muted-foreground')
    // Beside the avatar, a drawer of a phone has no place for a long name: it would break in a word
    const isMobile = useBreakpoint() === 'mobile'
    const name = memberName(member)
    return (
        <DrawerHeader className="items-start gap-3">
            <View className={`min-w-0 flex-1 gap-3 ${isMobile ? '' : 'flex-row'}`}>
                <Avatar
                    user={{ ...member, name }}
                    size={44}
                    palette="soft"
                    dimmed={member.state === 'disabled'}
                />
                <View className={`min-w-0 gap-0.5 ${isMobile ? '' : 'flex-1'}`}>
                    <Text className="text-xl font-semibold text-foreground">{name}</Text>
                    <Email member={member} />
                    <View className="flex-row pt-1">
                        <StateBadge state={member.state} />
                    </View>
                </View>
            </View>
            <DrawerCloseButton className="-mr-3 -mt-2 p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring">
                <X size={20} color={mutedColor} />
            </DrawerCloseButton>
        </DrawerHeader>
    )
}

/** With no name, the email is the title. */
function Email({ member: { name, email } }: { member: Member }) {
    if (!name || !email) return null
    return (
        <Text selectable className="text-sm text-muted-foreground">
            {email}
        </Text>
    )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View className="gap-2">
            <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
                {title}
            </Text>
            {children}
        </View>
    )
}

function RoleSection({ member }: { member: Member }) {
    const { role } = member
    if (!isRole(role)) return null
    return (
        <Section title="Role">
            <View className="gap-0.5">
                <Text className="text-base text-foreground">{roleLabel(member)}</Text>
                <Text className="text-sm text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</Text>
            </View>
        </Section>
    )
}

function InviteSection({ member }: { member: Member }) {
    const { role: ownRole } = useCurrentRole()
    if (member.state !== 'invited' || !outranks(ownRole, member.role)) return null
    const { id, name, email } = member
    return (
        <Section title="Invite">
            <InviteLinkPanel person={{ id, name, email: email ?? '' }} />
        </Section>
    )
}
