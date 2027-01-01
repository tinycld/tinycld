import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { RequireMfaSection } from '@tinycld/core/client/internal/components/settings/security/RequireMfaSection'
import { useRefreshOperator } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useFocusEffect } from 'one'

/** What the server asks of each person who signs in. */
export function SignInSecurityScreen() {
    return (
        <CoreSettingsScreen
            id="system-sign-in-security"
            title="Sign-in security"
            help="core:security-mfa"
        >
            <OperatorGate groups={['mfa']}>
                <SignInSections />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}

function SignInSections() {
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and another device can change the value meanwhile
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    return <RequireMfaSection />
}
