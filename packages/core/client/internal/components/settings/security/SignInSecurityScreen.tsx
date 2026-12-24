import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { RequireMfaSection } from '@tinycld/core/client/internal/components/settings/security/RequireMfaSection'
import { useRefreshSecurityOnFocus } from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

/** What the server asks of each person who signs in. */
export function SignInSecurityScreen() {
    return (
        <CoreSettingsScreen
            id="system-sign-in-security"
            title="Sign-in security"
            help="core:security-mfa"
        >
            <SuperuserSections />
        </CoreSettingsScreen>
    )
}

/** An owner can be no superuser, and the frame looks only at the role (G16). */
function SuperuserSections() {
    const { isSuperuser } = useCurrentRole()
    if (!isSuperuser) {
        return <ListMessage text="Only a person who manages the server can change this." />
    }
    return <SignInSections />
}

function SignInSections() {
    useRefreshSecurityOnFocus()
    return <RequireMfaSection />
}
