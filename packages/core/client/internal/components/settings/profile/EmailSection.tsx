import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { EmailDialog } from '@tinycld/core/client/internal/components/settings/profile/EmailDialog'
import {
    type EmailNote,
    useEmailSection,
} from '@tinycld/core/client/internal/components/settings/profile/use-email-section'
import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

export function EmailSection({ profile }: { profile: Profile }) {
    const { email, isConfirmed, dialog, note, ...actions } = useEmailSection(profile)
    const changeButton = useRef<ViewInstance>(null)
    // 44 px for a finger
    const className = useBreakpoint() === 'mobile' ? 'min-h-11' : undefined
    const label = email === null ? 'Add email' : 'Change email'
    return (
        <SettingsGroup title="Email">
            <View className="gap-3 p-4">
                <EmailState email={email} isConfirmed={isConfirmed} />
                <View className="flex-row flex-wrap gap-2">
                    <Button
                        // The type of the library says that the ref gets the props, and it gets the view
                        ref={changeButton as unknown as Ref<never>}
                        testID="profile-change-email"
                        variant="outline"
                        size="sm"
                        className={className}
                        onPress={actions.openDialog}
                    >
                        <ButtonText>{label}</ButtonText>
                    </Button>
                    <VerifyButton
                        isVisible={email !== null && !isConfirmed}
                        className={className}
                        onPress={actions.sendVerification}
                    />
                </View>
                <SentNote note={note} />
            </View>
            <EmailDialog
                key={dialog.id}
                title={label}
                isOpen={dialog.isOpen}
                email={email}
                onClose={actions.closeDialog}
                onRequested={actions.onRequested}
                onRestoreFocus={() => {
                    if (changeButton.current) moveFocus(changeButton.current)
                }}
            />
        </SettingsGroup>
    )
}

function EmailState({ email, isConfirmed }: { email: string | null; isConfirmed: boolean }) {
    if (email === null) {
        return (
            <Text testID="profile-email" className="text-base text-muted-foreground">
                Your account has no email. Without one, you cannot get a link for a new password.
            </Text>
        )
    }
    return (
        <View className="gap-1">
            <Text testID="profile-email" selectable className="text-base text-foreground">
                {email}
            </Text>
            <Text testID="profile-email-state" className="text-sm text-muted-foreground">
                {isConfirmed ? 'Confirmed' : 'Not confirmed yet'}
            </Text>
        </View>
    )
}

interface VerifyButtonProps {
    isVisible: boolean
    className: string | undefined
    onPress: () => void
}

function VerifyButton({ isVisible, ...props }: VerifyButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton testID="profile-verify-email" variant="outline" size="sm" {...props}>
            <ButtonText>Send a verification mail</ButtonText>
        </ServerActionButton>
    )
}

// The server gives the same answer when it sends no mail, so the app cannot know
const NO_MAIL =
    'If no mail comes, check the address. An administrator can tell you if this server sends mail.'

function SentNote({ note }: { note: EmailNote | null }) {
    return (
        <View accessibilityLiveRegion="polite" testID="profile-email-note">
            <NoteText note={note} />
        </View>
    )
}

function NoteText({ note }: { note: EmailNote | null }) {
    if (note === null) return null
    return (
        <View className="gap-1 rounded-lg bg-surface-secondary p-3">
            <Text className="text-sm text-foreground">{note.text}</Text>
            <Text className="text-sm text-muted-foreground">{NO_MAIL}</Text>
        </View>
    )
}
