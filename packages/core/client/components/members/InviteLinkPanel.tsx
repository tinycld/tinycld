import { MailLinkDialog } from '@tinycld/core/client/internal/components/members/MailLinkDialog'
import { useInviteLink } from '@tinycld/core/client/internal/components/members/use-invite-link'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { copyText } from '@tinycld/core/client/internal/lib/copy-text'
import type { InviteLink } from '@tinycld/core/client/internal/lib/members/invite-steps'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { InvitedPerson } from '@tinycld/core/client/lib/members/use-invite-member'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonIcon, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'
import { Check, Copy, Mail, RefreshCw } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface InviteLinkPanelProps {
    person: InvitedPerson
    /** The link that the server just gave (`onInvited` of `useInviteMember`). Without it, the user can make a new one. */
    link?: InviteLink
}

/** The link of an open invite, and the actions on the invite. Give it the id of the person as its `key`. */
export function InviteLinkPanel({ person, link: first }: InviteLinkPanelProps) {
    const { link, isWithdrawn, showLink, makeLink, withdraw } = useInviteLink(person.id, first)
    const { dialog, open, close } = useDialogs<'mail' | 'withdraw', never>('mail')
    const isOpen = (kind: typeof dialog.kind) => dialog.isOpen && dialog.kind === kind
    const name = person.name || person.email
    return (
        <View testID="invite-link-panel" className="gap-4">
            <NoLink name={name} isWithdrawn={isWithdrawn} isVisible={link === null} />
            <LinkBox key={link?.expiresAt} link={link} name={name} />
            <LinkActions
                isWithdrawn={isWithdrawn}
                onMake={makeLink}
                onMail={() => open('mail')}
                onWithdraw={() => open('withdraw')}
            />
            <MailLinkDialog
                key={dialog.id}
                person={person}
                isOpen={isOpen('mail')}
                onClose={close}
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

interface NoLinkProps {
    name: string
    isWithdrawn: boolean
    isVisible: boolean
}

function NoLink({ name, isWithdrawn, isVisible }: NoLinkProps) {
    if (!isVisible) return null
    const text = isWithdrawn
        ? `The invite is withdrawn. The old link does not work. To invite ${name} again, make a new link.`
        : `${name} did not join yet. The app shows a link only when it is new. To invite this person again, make a new link. An older link, if there is one, stops.`
    return (
        <Text
            testID="invite-link-status"
            accessibilityLiveRegion="polite"
            className="text-sm text-foreground"
        >
            {text}
        </Text>
    )
}

function LinkBox({ link, name }: { link: InviteLink | null; name: string }) {
    const touchTarget = useTouchTarget()
    const copy = useMutation({ mutationFn: () => copyText(link?.url ?? '') })
    if (link === null) return null
    const copied = copy.isSuccess
    return (
        <View className="gap-3">
            <Text className="text-sm text-foreground">
                {`Send this link only to ${name}. The person who opens it sets the password of the account.`}
            </Text>
            <View className="rounded-lg border border-border bg-surface p-3">
                <Text
                    testID="invite-link-url"
                    selectable
                    className="font-mono text-sm text-foreground web:break-all"
                >
                    {link.url}
                </Text>
            </View>
            <View className="flex-row flex-wrap items-center gap-3">
                <Button size="sm" className={touchTarget} onPress={() => copy.mutate()}>
                    <ButtonIcon as={copied ? Check : Copy} />
                    <ButtonText>{copied ? 'Copied' : 'Copy link'}</ButtonText>
                </Button>
                <Text className="text-sm text-muted-foreground">
                    {`Works until ${formatDate(link.expiresAt)}`}
                </Text>
            </View>
            <MailNote address={link.mailedTo} />
        </View>
    )
}

/** The answer of the server does not tell if the mail went out, so the text must not say that it did. */
function MailNote({ address }: { address: string | null }) {
    if (address === null) return null
    return (
        <Text testID="invite-link-mailed" className="text-sm text-muted-foreground">
            {`The server also sends the link to ${address}, if it is set up to send email. If no email arrives, send the link yourself.`}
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
