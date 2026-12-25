import {
    MemberSection,
    SectionText,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import { useMemberAccount } from '@tinycld/core/client/internal/lib/members/use-member-account'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import type { MemberActions } from '@tinycld/core/shared/internal/lib/member-actions'
import { useState } from 'react'
import { View } from 'react-native'

interface AccountSectionProps {
    member: Member
    actions: Pick<MemberActions, 'canDisable' | 'canEnable'>
}

const activeText = (name: string) =>
    `${name} is signed out at once and cannot sign in. The app passwords stop, and they do not come back. A reset link that was sent stops too. The share links of this person do not work while the account is disabled. The data and the groups stay, and you can enable the account later.`

const invitedText = (name: string) =>
    `${name} cannot join. The invite link that was sent stops at once. The groups stay, and you can enable the account later: then make a new link and send it.`

const DISABLED_TEXT = 'The account is disabled: this person cannot sign in. The data stays.'
const LINKS_WORK_AGAIN =
    'When you enable the account, the share links of this person also work again.'

function sectionText({ role }: Member, canEnable: boolean): string {
    if (!canEnable) return 'A person with a disabled account cannot sign in. The data stays.'
    // The links of a guest do not work after the enable
    return role === 'guest' ? DISABLED_TEXT : `${DISABLED_TEXT} ${LINKS_WORK_AGAIN}`
}

/** Disables and enables the account. */
export function AccountSection({ member, actions }: AccountSectionProps) {
    const { setDisabled } = useMemberAccount(member.id)
    const [isAsking, setIsAsking] = useState(false)
    const touchTarget = useTouchTarget()
    const { canDisable, canEnable } = actions
    // Another manager made the question useless. Without this, it comes back when the action does.
    if (isAsking && !canDisable) setIsAsking(false)
    if (!canDisable && !canEnable) return null
    const name = memberName(member)
    const onPress = () => {
        if (setDisabled.isPending) return
        if (canEnable) setDisabled.mutate(false)
        else setIsAsking(true)
    }
    // One button for the two actions: it keeps the focus when the action changes
    return (
        <MemberSection title="Account">
            <SectionText>{sectionText(member, canEnable)}</SectionText>
            <View className="flex-row">
                <ServerActionButton
                    testID={canEnable ? 'member-enable' : 'member-disable'}
                    variant="outline"
                    size="sm"
                    className={touchTarget}
                    onPress={onPress}
                >
                    <ButtonText className={canEnable ? '' : 'text-danger'}>
                        {canEnable ? 'Enable the account' : 'Disable the account'}
                    </ButtonText>
                </ServerActionButton>
            </View>
            <ConfirmDialog
                isOpen={isAsking}
                onClose={() => setIsAsking(false)}
                // Also after a failure, which shows a message of its own
                onConfirm={() => setDisabled.mutate(true, { onSettled: () => setIsAsking(false) })}
                title="Disable the account"
                message={member.state === 'invited' ? invitedText(name) : activeText(name)}
                confirmLabel="Disable"
                isDestructive
                isSubmitting={setDisabled.isPending}
            />
        </MemberSection>
    )
}
