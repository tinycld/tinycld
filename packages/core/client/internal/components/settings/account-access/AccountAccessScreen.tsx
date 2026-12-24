import { DeleteAccountDialog } from '@tinycld/core/client/internal/components/settings/account-access/DeleteAccountDialog'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

/** What ends the own account. There is no choice of a new owner for the work: only an owner or an admin gives it away. */
export function AccountAccessScreen() {
    return (
        <CoreSettingsScreen id="account-access" title="Account access" help="core:account-settings">
            <DeleteAccountSection />
        </CoreSettingsScreen>
    )
}

function DeleteAccountSection() {
    const { dialog, open, close } = useDialogs<'delete', never>('delete')
    const touchTarget = useTouchTarget()
    return (
        <SettingsGroup title="Delete the account">
            <View className="gap-3 p-4">
                <Text className="text-sm text-foreground">
                    You lose the access to the organization at once, on each device. Your name and
                    your work stay in the organization. The delete is final, also for your work.
                </Text>
                <Text className="text-sm text-foreground">
                    To give your work to another person, do not delete the account here. Ask an
                    owner or an admin to remove your account.
                </Text>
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
