import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { AppPasswordsSection } from '@tinycld/core/client/internal/components/settings/security/AppPasswordsSection'
import { ChangePasswordSection } from '@tinycld/core/client/internal/components/settings/security/ChangePasswordSection'
import { SessionsSection } from '@tinycld/core/client/internal/components/settings/security/SessionsSection'
import { TotpSection } from '@tinycld/core/client/internal/components/settings/security/TotpSection'
import { useRefreshSecurityOnFocus } from '@tinycld/core/client/internal/components/settings/security/use-security-state'

/** What protects the own account: the password, the second factor, the signed-in devices and the app passwords. */
export function SecurityScreen() {
    return (
        <CoreSettingsScreen id="account-security" title="Security" help="core:account-settings">
            <SecuritySections />
        </CoreSettingsScreen>
    )
}

function SecuritySections() {
    useRefreshSecurityOnFocus()
    return (
        <>
            <ChangePasswordSection />
            <TotpSection />
            <SessionsSection />
            <AppPasswordsSection />
        </>
    )
}
