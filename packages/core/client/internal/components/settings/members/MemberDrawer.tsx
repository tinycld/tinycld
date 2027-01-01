import { Avatar } from '@tinycld/core/client/components/Avatar'
import { InviteLinkPanel } from '@tinycld/core/client/components/members/InviteLinkPanel'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { AccountSection } from '@tinycld/core/client/internal/components/settings/members/AccountSection'
import { StateBadge } from '@tinycld/core/client/internal/components/settings/members/MemberBadges'
import { MemberGroupsSection } from '@tinycld/core/client/internal/components/settings/members/MemberGroupsSection'
import { MemberSection } from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { PackageAccessSection } from '@tinycld/core/client/internal/components/settings/members/PackageAccessSection'
import { RemoveSection } from '@tinycld/core/client/internal/components/settings/members/RemoveSection'
import { RoleSection } from '@tinycld/core/client/internal/components/settings/members/RoleSection'
import { SignInHelpSection } from '@tinycld/core/client/internal/components/settings/members/SignInHelpSection'
import { useLinkEnds } from '@tinycld/core/client/internal/lib/members/use-account-link'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerCloseButton,
    DrawerContent,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import type { MemberActions } from '@tinycld/core/shared/internal/lib/member-actions'
import { X } from 'lucide-react-native'
import { Platform, Text, View } from 'react-native'

interface MemberDrawerProps {
    /** The drawer is open while there is a member. */
    member: Member | undefined
    /** Null while the server did not tell enough. */
    actions: MemberActions | null
    /** The answer of the server about the accounts did not load. */
    hasFailed: boolean
    onRetry: () => void
    onClose: () => void
    /** The manager removed the member. The caller takes the member away. */
    onRemoved: (userId: string) => void
    /** The member is gone, and the row that opened the drawer too. */
    isMemberGone: boolean
    /** Moves the focus to the list of the members. */
    focusList: () => void
    /** Native: to the row that opened the drawer, or to the list when that row is gone. */
    focusOpener: () => void
}

export function MemberDrawer(all: MemberDrawerProps) {
    const { onClose, isMemberGone, focusList, focusOpener, ...props } = all
    const { member } = props
    const isMobile = useBreakpoint() === 'mobile'
    // Web gives the focus back by itself, to the row. Native has no such restore
    const onWeb = isMemberGone ? focusList : undefined
    return (
        <Drawer
            isOpen={member !== undefined}
            onClose={onClose}
            onRestoreFocus={Platform.OS === 'web' ? onWeb : focusOpener}
            anchor="right"
            size={isMobile ? 'full' : 'md'}
        >
            <DrawerBackdrop hasOwnClose />
            <OpenedMember key={member?.id} {...props} />
        </Drawer>
    )
}

type OpenedMemberProps = Omit<
    MemberDrawerProps,
    'onClose' | 'isMemberGone' | 'focusList' | 'focusOpener'
>

function OpenedMember(props: OpenedMemberProps) {
    const { member, actions, hasFailed, onRetry, onRemoved } = props
    if (member === undefined) return null
    return (
        <DrawerContent aria-label={memberName(member)}>
            <MemberHeader member={member} />
            {/* The space at the sides: the body cuts the focus ring of a control that goes to its edge */}
            <DrawerBody className="-mx-1 flex-1" keyboardShouldPersistTaps="handled">
                <View className="gap-6 px-1">
                    <ActionsFailure isVisible={hasFailed && actions === null} onRetry={onRetry} />
                    <RoleSection
                        member={member}
                        roles={actions?.roles ?? []}
                        reason={reasonOf(member, actions)}
                    />
                    <InviteSection member={member} isVisible={actions?.canInviteAgain === true} />
                    <PackageAccessSection member={member} />
                    <MemberGroupsSection userId={member.id} />
                    <SlotEntries name="core.memberDrawer" props={{ userId: member.id }} />
                    <MemberActionSections
                        member={member}
                        actions={actions}
                        onRetry={onRetry}
                        onRemoved={onRemoved}
                    />
                </View>
            </DrawerBody>
        </DrawerContent>
    )
}

/** Why the manager has no action, or null. */
function reasonOf(member: Member, actions: MemberActions | null): string | null {
    if (member.isSelf) {
        return 'This is your account. You cannot change your own role, disable yourself or remove yourself here.'
    }
    if (actions === null || actions.roles.length > 0) return null
    if (actions.canSignOut) {
        return 'This is the last owner. Make another person an owner before you change this role.'
    }
    return 'Your role does not permit changes to this account.'
}

interface MemberActionSectionsProps {
    member: Member
    actions: MemberActions | null
    onRetry: () => void
    onRemoved: (userId: string) => void
}

function MemberActionSections(props: MemberActionSectionsProps) {
    const { member, actions, onRetry, onRemoved } = props
    if (actions === null) return null
    return (
        <>
            <SignInHelpSection member={member} actions={actions} onRetry={onRetry} />
            <AccountSection member={member} actions={actions} />
            <RemoveSection
                member={member}
                canRemove={actions.canRemove}
                onRemoved={() => onRemoved(member.id)}
            />
        </>
    )
}

function ActionsFailure({ isVisible, onRetry }: { isVisible: boolean; onRetry: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View testID="member-actions-failure" className="flex-row items-center gap-3">
            <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-foreground">
                You cannot change this account now, because its state did not load.
            </Text>
            <Button variant="outline" size="sm" className={touchTarget} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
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
                <View aria-hidden>
                    <Avatar
                        user={{ ...member, name }}
                        size={44}
                        palette="soft"
                        dimmed={member.state === 'disabled'}
                    />
                </View>
                <View className={`min-w-0 gap-0.5 ${isMobile ? '' : 'flex-1'}`}>
                    <Text className="text-xl font-semibold text-foreground">{name}</Text>
                    <Email member={member} />
                    <View className="flex-row pt-1">
                        <StateBadge state={member.state} />
                    </View>
                </View>
            </View>
            <DrawerCloseButton
                aria-label="Close"
                className="-mr-3 -mt-2 p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring"
            >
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

function InviteSection({ member, isVisible }: { member: Member; isVisible: boolean }) {
    // Here and not in the panel, which goes away while the account is disabled
    const linkEnds = useLinkEnds(member)
    if (!isVisible) return null
    const { id, name, email } = member
    return (
        <MemberSection title="Invite">
            <InviteLinkPanel person={{ id, name, email: email ?? '' }} linkEnds={linkEnds} />
        </MemberSection>
    )
}
