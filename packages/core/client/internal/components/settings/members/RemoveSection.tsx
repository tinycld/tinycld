import {
    MemberSection,
    SectionText,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { RemoveMemberDialog } from '@tinycld/core/client/internal/components/settings/members/RemoveMemberDialog'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { type Ref, useRef } from 'react'
import { Platform, View, type ViewInstance } from 'react-native'

interface RemoveSectionProps {
    member: Member
    canRemove: boolean
    onRemoved: () => void
}

/** Takes the person out of the organization for ever. "Disable" is the way that a manager can take back. */
export function RemoveSection({ member, canRemove, onRemoved }: RemoveSectionProps) {
    const { dialog, open, close } = useDialogs<'remove', never>('remove')
    const button = useRef<ViewInstance>(null)
    const touchTarget = useTouchTarget()
    // Another manager made the question useless. Without this, it comes back when the action does.
    if (dialog.isOpen && !canRemove) close()
    if (!canRemove) return null
    // Only native needs it: web has a default restore. On web, after a removal, it would run in place of the one of the
    // drawer, and the button is gone then.
    const focusButton = () => {
        if (button.current) moveFocus(button.current)
    }
    return (
        <MemberSection title="Remove">
            <SectionText>
                The person leaves the organization for ever. You choose what happens to the work.
            </SectionText>
            <View className="flex-row">
                <ServerActionButton
                    // The type of the library says that the ref gets the props, and it gets the view
                    ref={button as unknown as Ref<never>}
                    testID="member-remove"
                    variant="outline"
                    size="sm"
                    className={touchTarget}
                    onPress={() => open('remove')}
                >
                    <ButtonText className="text-danger">Remove from the organization</ButtonText>
                </ServerActionButton>
            </View>
            <RemoveMemberDialog
                key={dialog.id}
                member={member}
                isOpen={dialog.isOpen}
                onClose={close}
                onRemoved={onRemoved}
                onRestoreFocus={Platform.OS === 'web' ? undefined : focusButton}
            />
        </MemberSection>
    )
}
