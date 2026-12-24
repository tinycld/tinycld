import { MailLinkDialog } from '@tinycld/core/client/internal/components/members/MailLinkDialog'
import { MemberLinkBox } from '@tinycld/core/client/internal/components/members/MemberLinkBox'
import {
    useInviteLink,
    useMailInviteLink,
} from '@tinycld/core/client/internal/components/members/use-invite-link'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { InvitedPerson } from '@tinycld/core/client/lib/members/use-invite-member'
import { Button, ButtonIcon, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'
import { isRole, ROLE_LABELS } from '@tinycld/core/shared/lib/roles'
import { Mail, RefreshCw } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface InviteLinkPanelProps {
    person: InvitedPerson
    /**
     * The link that the server just gave (`onInvited` of `useInviteMember`), or null when its answer got lost. Without it,
     * the user can make a new one.
     */
    link?: MemberLink | null
    /** `droppedChange` of `useInviteMember`: the panel then says that the invite is not what the form has now. */
    droppedChange?: { role: string }
    /** How many times a change of the account ended the links that were sent. Each new number takes the link away. */
    linkEnds?: number
}

/** The link of an open invite, and the actions on the invite. Give it the id of the person as its `key`. */
export function InviteLinkPanel(props: InviteLinkPanelProps) {
    const { person, link: first, droppedChange, linkEnds = 0 } = props
    const { link, isWithdrawn, showLink, makeLink, withdraw } = useInviteLink(
        person.id,
        first ?? undefined,
        linkEnds
    )
    const mailLink = useMailInviteLink(person.id)
    const { dialog, open, close } = useDialogs<'mail' | 'withdraw', never>('mail')
    const isOpen = (kind: typeof dialog.kind) => dialog.isOpen && dialog.kind === kind
    const name = person.name || person.email
    return (
        <View testID="invite-link-panel" className="gap-4">
            <DroppedChange
                email={person.email}
                role={droppedChange?.role}
                isVisible={droppedChange !== undefined && !isWithdrawn}
            />
            <NoLink
                name={name}
                isWithdrawn={isWithdrawn}
                isEnded={linkEnds > 0}
                mailedTo={first === null ? person.email : null}
                isVisible={link === null}
            />
            <MemberLinkBox
                key={link?.expiresAt}
                link={link}
                testID="invite-link"
                text={`Send this link only to ${name}. The person who opens it sets the password of the account.`}
                until={formatDate(link?.expiresAt ?? null)}
            />
            <LinkActions
                isWithdrawn={isWithdrawn}
                onMake={makeLink}
                onMail={() => open('mail')}
                onWithdraw={() => open('withdraw')}
            />
            <MailLinkDialog
                key={dialog.id}
                isOpen={isOpen('mail')}
                onClose={close}
                title="Email a new link"
                description="This makes a new link and sends it. An older link then stops."
                actionLabel="Send new link"
                testID="invite-link-email"
                operation="members.mail-invite-link"
                email={person.email}
                send={mailLink}
                onSent={showLink}
            />
            <ConfirmDialog
                isOpen={isOpen('withdraw')}
                onClose={close}
                // Also after a failure, which shows a message of its own
                onConfirm={() => withdraw.mutate(undefined, { onSettled: close })}
                title="Withdraw the invite"
                message={`The link of ${name} stops at once. The person stays in the list of members, and you can make a new link later.`}
                confirmLabel="Withdraw"
                isDestructive
                isSubmitting={withdraw.isPending}
            />
        </View>
    )
}

interface DroppedChangeProps {
    email: string
    role: string | undefined
    isVisible: boolean
}

/** Without it, a wrong person keeps the invite, or a person keeps a role that is too high, and nobody knows. */
function DroppedChange({ email, role, isVisible }: DroppedChangeProps) {
    if (!isVisible) return null
    const label = isRole(role) ? ROLE_LABELS[role] : role
    return (
        <View
            testID="invite-change-dropped"
            accessibilityRole="alert"
            className="rounded-lg border border-border bg-surface p-3"
        >
            <Text className="text-sm text-foreground">
                {`The first try made the invite, for ${email} as ${label}. Your change was not used. If the address is wrong, remove this person from the list of members and invite the right person. You can change the role in the list of members.`}
            </Text>
        </View>
    )
}

interface NoLinkProps {
    name: string
    isWithdrawn: boolean
    isEnded: boolean
    /** The address of the first mail, when the answer with its link got lost. */
    mailedTo: string | null
    isVisible: boolean
}

function noLinkText({ name, isWithdrawn, isEnded, mailedTo }: Omit<NoLinkProps, 'isVisible'>) {
    if (isWithdrawn) {
        return `The invite is withdrawn. The old link does not work. To invite ${name} again, make a new link.`
    }
    if (isEnded) {
        return `The link that was sent does not work now. To invite ${name} again, make a new link.`
    }
    if (mailedTo !== null) {
        return `The invite for ${name} is made, but its link did not arrive here. The server sends the link to ${mailedTo}, if it is set up to send email. To get a link here, make a new link. The link in the mail then stops.`
    }
    return `${name} did not join yet. The app shows a link only when it is new. To invite this person again, make a new link. An older link, if there is one, stops.`
}

function NoLink({ isVisible, ...props }: NoLinkProps) {
    if (!isVisible) return null
    return (
        <Text
            testID="invite-link-status"
            accessibilityLiveRegion="polite"
            className="text-sm text-foreground"
        >
            {noLinkText(props)}
        </Text>
    )
}

interface LinkActionsProps {
    isWithdrawn: boolean
    onMake: () => void
    onMail: () => void
    onWithdraw: () => void
}

function LinkActions({ isWithdrawn, onMake, onMail, onWithdraw }: LinkActionsProps) {
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-row flex-wrap items-center gap-2">
            <ServerActionButton
                variant="outline"
                size="sm"
                className={touchTarget}
                onPress={onMake}
                accessibilityHint="An older link then stops"
            >
                <ButtonIcon as={RefreshCw} />
                <ButtonText>Make a new link</ButtonText>
            </ServerActionButton>
            <Button variant="outline" size="sm" className={touchTarget} onPress={onMail}>
                <ButtonIcon as={Mail} />
                <ButtonText>Email a new link</ButtonText>
            </Button>
            <WithdrawButton isVisible={!isWithdrawn} onPress={onWithdraw} />
        </View>
    )
}

function WithdrawButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button variant="ghost" size="sm" className={touchTarget} onPress={onPress}>
            <ButtonText className="text-danger">Withdraw invite</ButtonText>
        </Button>
    )
}
