import {
    MemberSection,
    SectionText,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { RemoveMemberDialog } from '@tinycld/core/client/internal/components/settings/members/RemoveMemberDialog'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { View } from 'react-native'

interface RemoveSectionProps {
    member: Member
    canRemove: boolean
    onRemoved: () => void
}

/** Takes the person out of the organization for ever. "Disable" is the way that a manager can take back. */
export function RemoveSection({ member, canRemove, onRemoved }: RemoveSectionProps) {
    const { dialog, open, close } = useDialogs<'remove', never>('remove')
    const touchTarget = useTouchTarget()
    // Another manager made the question useless. Without this, it comes back when the action does.
    if (dialog.isOpen && !canRemove) close()
    if (!canRemove) return null
    return (
        <MemberSection title="Remove">
            <SectionText>
                The person leaves the organization for ever. You choose what happens to the work.
            </SectionText>
            <View className="flex-row">
                <ServerActionButton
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
            />
        </MemberSection>
    )
}
