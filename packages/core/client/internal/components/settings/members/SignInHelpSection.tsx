import { MailLinkDialog } from '@tinycld/core/client/internal/components/members/MailLinkDialog'
import { MemberLinkBox } from '@tinycld/core/client/internal/components/members/MemberLinkBox'
import {
    MemberSection,
    SectionText,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import {
    useAccountLink,
    useLinkEnds,
} from '@tinycld/core/client/internal/lib/members/use-account-link'
import {
    useMemberAccount,
    useResetLink,
    useResetMfa,
} from '@tinycld/core/client/internal/lib/members/use-member-account'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { Button, ButtonIcon, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import type { MemberActions } from '@tinycld/core/shared/internal/lib/member-actions'
import { formatTime } from '@tinycld/core/shared/lib/format-utils'
import { KeyRound, LogOut, Mail, ShieldOff } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { Platform, Text, View, type ViewInstance } from 'react-native'

type HelpActions = Pick<MemberActions, 'canResetPassword' | 'canResetMfa' | 'canSignOut'>

interface SignInHelpSectionProps {
    member: Member
    actions: HelpActions
}

/** For a member who cannot sign in, or who lost a device. `onRetry` reads the state of two-step verification again. */
export function SignInHelpSection({
    member,
    actions,
    onRetry,
}: SignInHelpSectionProps & { onRetry: () => void }) {
    const { canResetPassword, canResetMfa, canSignOut } = actions
    if (!canResetPassword && !canResetMfa && !canSignOut) return null
    return (
        <MemberSection title="Sign-in help">
            <MfaStatus isEnrolled={member.mfaEnrolled} onRetry={onRetry} />
            <SignInHelp member={member} actions={actions} />
        </MemberSection>
    )
}

/** The actions of the section need an answer of the server, so a null here is a later read that failed. */
function MfaStatus({ isEnrolled, onRetry }: { isEnrolled: boolean | null; onRetry: () => void }) {
    const touchTarget = useTouchTarget()
    if (isEnrolled === null) {
        return (
            <View testID="member-mfa-unknown" className="flex-row items-center gap-3">
                <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-foreground">
                    The state of two-step verification is not known now, because it did not load.
                </Text>
                <Button variant="outline" size="sm" className={touchTarget} onPress={onRetry}>
                    <ButtonText>Try again</ButtonText>
                </Button>
            </View>
        )
    }
    return (
        <Text testID="member-mfa-status" className="text-sm text-muted-foreground">
            {`Two-step verification is ${isEnrolled ? 'on' : 'off'}.`}
        </Text>
    )
}

type DialogKind = 'mail' | 'mfa' | 'sign-out'

function SignInHelp({ member, actions }: SignInHelpSectionProps) {
    // The link is a secret: it lives only here, and it goes away with the drawer
    const { link, isEnded, showLink, endLink } = useAccountLink(useLinkEnds(member))
    const { withProof, dialog: proofDialog } = useReauth()
    const makeResetLink = useResetLink(member.id, withProof)
    const makeLink = useMutation({
        mutationKey: ['members', 'reset-link'],
        // The answer is a secret, which must not stay in the cache after the drawer
        gcTime: 0,
        mutationFn: () => makeResetLink(null),
        onSuccess: showLink,
    })
    const { signOut } = useMemberAccount(member.id)
    const { dialog, open, close } = useDialogs<DialogKind, never>('mail')
    const mailButton = useRef<ViewInstance>(null)
    const mfaButton = useRef<ViewInstance>(null)
    const isOpen = (kind: DialogKind) => dialog.isOpen && dialog.kind === kind
    const name = memberName(member)
    const make = () => {
        // The reset takes the link out of the cache of the mutations
        if (!makeLink.isPending) makeLink.mutate(undefined, { onSettled: makeLink.reset })
    }
    // After Escape during the reset, the button has the focus again, and it goes away soon
    const leaveMfaButton = () => {
        if (Platform.OS !== 'web' || mfaButton.current === null) return
        // On web the instance is the element
        const element = mfaButton.current as unknown as Element
        if (document.activeElement === element) mailButton.current?.focus()
    }
    return (
        <View className="gap-4">
            <HelpButtons
                canResetPassword={actions.canResetPassword}
                canResetMfa={actions.canResetMfa && member.mfaEnrolled === true}
                canSignOut={actions.canSignOut}
                onMake={make}
                onOpen={open}
                mailButton={mailButton}
                mfaButton={mfaButton}
            />
            <MemberLinkBox
                key={link?.expiresAt}
                link={link}
                testID="reset-link"
                text={`Send this link only to ${name}. The person who opens it chooses a new password. Then each session ends, and the app passwords stop.`}
                until={formatTime(link?.expiresAt ?? null)}
            />
            <EndedLinkNote isVisible={isEnded} />
            <SignedOutNote isVisible={signOut.isSuccess} name={name} />
            <MailResetDialog
                key={`mail-${dialog.id}`}
                member={member}
                isOpen={isOpen('mail')}
                onClose={close}
                onSent={showLink}
            />
            <ResetMfaDialog
                key={`mfa-${dialog.id}`}
                member={member}
                isOpen={isOpen('mfa')}
                onClose={close}
                onReset={() => {
                    endLink()
                    leaveMfaButton()
                }}
                onRestoreFocus={wasReset => {
                    // The reset takes away the button that opened the dialog, which can still be there now
                    const opener = wasReset ? null : mfaButton.current
                    const target = opener ?? mailButton.current
                    if (target) moveFocus(target)
                }}
            />
            <ConfirmDialog
                isOpen={isOpen('sign-out')}
                onClose={close}
                // Also after a failure, which shows a message of its own
                onConfirm={() =>
                    signOut.mutate(undefined, { onSuccess: endLink, onSettled: close })
                }
                title="Sign out everywhere"
                message={`${name} is signed out on each device at once. A reset link that was sent stops. The password stays the same, and the app passwords still work.`}
                confirmLabel="Sign out"
                isDestructive
                isSubmitting={signOut.isPending}
            />
            {proofDialog}
        </View>
    )
}

interface HelpButtonsProps extends HelpActions {
    onMake: () => void
    onOpen: (kind: DialogKind) => void
    mailButton: Ref<ViewInstance>
    mfaButton: Ref<ViewInstance>
}

function HelpButtons(props: HelpButtonsProps) {
    const { canResetPassword, canResetMfa, canSignOut, onMake, onOpen } = props
    return (
        <View className="flex-row flex-wrap gap-2">
            <MakeLinkButton isVisible={canResetPassword} onPress={onMake} />
            <DialogButton
                isVisible={canResetPassword}
                buttonRef={props.mailButton}
                testID="member-send-reset"
                icon={Mail}
                label="Email a reset link"
                onPress={() => onOpen('mail')}
            />
            <DialogButton
                isVisible={canResetMfa}
                buttonRef={props.mfaButton}
                testID="member-mfa-reset"
                icon={ShieldOff}
                label="Reset two-step verification"
                onPress={() => onOpen('mfa')}
            />
            <DialogButton
                isVisible={canSignOut}
                testID="member-sign-out"
                icon={LogOut}
                label="Sign out everywhere"
                onPress={() => onOpen('sign-out')}
            />
        </View>
    )
}

function MakeLinkButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <ServerActionButton
            testID="member-make-reset"
            variant="outline"
            size="sm"
            className={touchTarget}
            accessibilityHint="An older link then stops"
            onPress={onPress}
        >
            <ButtonIcon as={KeyRound} />
            <ButtonText>Make a reset link</ButtonText>
        </ServerActionButton>
    )
}

interface DialogButtonProps {
    isVisible: boolean
    buttonRef?: Ref<ViewInstance>
    testID: string
    icon: typeof Mail
    label: string
    onPress: () => void
}

function DialogButton({ isVisible, buttonRef, testID, icon, label, onPress }: DialogButtonProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            // The type of the library says that the ref gets the props, and it gets the view
            ref={buttonRef as unknown as Ref<never>}
            testID={testID}
            variant="outline"
            size="sm"
            className={touchTarget}
            onPress={onPress}
        >
            <ButtonIcon as={icon} />
            <ButtonText>{label}</ButtonText>
        </Button>
    )
}

function EndedLinkNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View testID="reset-link-ended" accessibilityLiveRegion="polite">
            <SectionText>
                The reset link does not work now. If it is necessary, make a new one.
            </SectionText>
        </View>
    )
}

function SignedOutNote({ isVisible, name }: { isVisible: boolean; name: string }) {
    if (!isVisible) return null
    return (
        <View testID="member-signed-out" accessibilityLiveRegion="polite">
            <SectionText>{`${name} is signed out on each device.`}</SectionText>
        </View>
    )
}

interface HelpDialogProps {
    member: Member
    isOpen: boolean
    onClose: () => void
}

interface MailResetDialogProps extends HelpDialogProps {
    onSent: (link: MemberLink) => void
}

function MailResetDialog({ member, isOpen, onClose, onSent }: MailResetDialogProps) {
    const { withProof, dialog: proofDialog } = useReauth()
    const sendLink = useResetLink(member.id, withProof)
    return (
        <MailLinkDialog
            isOpen={isOpen}
            onClose={onClose}
            title="Email a reset link"
            description="The person who opens the link chooses a new password. So send it only to an address that you know. An older link stops."
            actionLabel="Send link"
            testID="reset-link-email"
            operation="members.mail-reset-link"
            email={member.email ?? ''}
            send={sendLink}
            onSent={onSent}
            proofDialog={proofDialog}
        />
    )
}

interface ResetMfaDialogProps extends HelpDialogProps {
    onReset: () => void
    onRestoreFocus: (wasReset: boolean) => void
}

function ResetMfaDialog(props: ResetMfaDialogProps) {
    const { member, isOpen, onClose, onReset, onRestoreFocus } = props
    const { withProof, dialog: proofDialog } = useReauth()
    // A ref: the dialog can close before the screen shows the end of the mutation
    const wasReset = useRef(false)
    const resetMfa = useResetMfa(member.id, withProof, () => {
        wasReset.current = true
        onReset()
    })
    const name = memberName(member)
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={onClose}
            // Also after a failure, which shows a message of its own
            onConfirm={() => resetMfa.mutate(undefined, { onSettled: onClose })}
            title="Reset two-step verification"
            message={`First make sure that ${name} asked for this. It removes the authenticator app and the recovery codes, and signs this person out everywhere. A reset link that was sent stops. The app passwords still work: only a new password stops them.`}
            confirmLabel="Reset"
            isDestructive
            isSubmitting={resetMfa.isPending}
            onRestoreFocus={() => onRestoreFocus(wasReset.current)}
        >
            {proofDialog}
        </ConfirmDialog>
    )
}
