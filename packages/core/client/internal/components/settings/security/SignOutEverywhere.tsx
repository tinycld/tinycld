import { signOutEverywhere } from '@tinycld/core/client/internal/components/settings/security/sign-out-everywhere'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'
import { View } from 'react-native'

const MESSAGE =
    'This device and each other device are signed out. They get no push messages until somebody signs in there again. Your app passwords continue to work until you revoke them.'

/** It shows also when this device is the only one in the list: another session can start before the press. */
export function SignOutEverywhere() {
    const db = useDb()
    const touchTarget = useTouchTarget()
    const [isOpen, setIsOpen] = useState(false)
    // The server would end the sessions of the administrator, and not those of the user on the screen
    if (db === null || db.auth.impersonating !== null) return null
    const signOut = () => {
        setIsOpen(false)
        // A screen of a user who is gone must not sign out the next one
        if (!db.isClosed) void signOutEverywhere(db.auth)
    }
    return (
        <View className="flex-row border-t border-border p-4">
            <ServerActionButton
                testID="sign-out-everywhere"
                variant="outline"
                size="sm"
                className={touchTarget}
                onPress={() => setIsOpen(true)}
            >
                <ButtonText className="text-danger">Sign out everywhere</ButtonText>
            </ServerActionButton>
            <ConfirmDialog
                isOpen={isOpen}
                onClose={() => setIsOpen(false)}
                onConfirm={signOut}
                title="Sign out everywhere?"
                message={MESSAGE}
                confirmLabel="Sign out everywhere"
                confirmTestID="sign-out-everywhere-confirm"
                isDestructive
            />
        </View>
    )
}
