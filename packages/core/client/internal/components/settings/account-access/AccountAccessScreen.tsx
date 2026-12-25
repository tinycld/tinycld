import { DeleteAccountDialog } from '@tinycld/core/client/internal/components/settings/account-access/DeleteAccountDialog'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

/** What ends the own account. There is no choice of a new owner for the work: only the person who removes a member gives it away. */
export function AccountAccessScreen() {
    return (
        <CoreSettingsScreen id="account-access" title="Account access" help="core:account-settings">
            <DeleteAccountSection />
        </CoreSettingsScreen>
    )
}

/** A manager removes only a person with a lower role. Null while the role is not known. */
function removerOf({ role, isSuperuser }: ReturnType<typeof useCurrentRole>): string | null {
    if (role === null) return null
    if (isSuperuser || role === 'owner') return 'the person who manages the server'
    return role === 'admin' ? 'an owner' : 'an owner or an admin'
}

function HandOver() {
    const remover = removerOf(useCurrentRole())
    if (remover === null) return null
    return (
        <Text className="text-sm text-foreground">
            {`To give your work to another person, do not delete the account here. Ask ${remover} to remove your account.`}
        </Text>
    )
}

function DeleteAccountSection() {
    const { dialog, open, close } = useDialogs<'delete', never>('delete')
    const touchTarget = useTouchTarget()
    return (
        <SettingsGroup title="Delete the account">
            <View className="gap-3 p-4">
                <Text className="text-sm text-foreground">
                    You lose the access to the organization at once, on each device. Your name, your
                    picture and your work stay in the organization. Your published reports go to an
                    owner or an admin. Your shared report drafts stay. Your report drafts that are
                    not shared are deleted. To take your picture away, remove it first in Settings →
                    Profile. The delete is final, also for your work.
                </Text>
                <HandOver />
                <View className="flex-row">
                    <ServerActionButton
                        testID="account-delete"
                        variant="outline"
                        size="sm"
                        className={touchTarget}
                        onPress={() => open('delete')}
                    >
                        <ButtonText className="text-danger">Delete my account</ButtonText>
                    </ServerActionButton>
                </View>
            </View>
            <DeleteAccountDialog key={dialog.id} isOpen={dialog.isOpen} onClose={close} />
        </SettingsGroup>
    )
}
