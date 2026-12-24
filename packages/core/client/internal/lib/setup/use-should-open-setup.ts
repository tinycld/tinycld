import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import { shouldOpenWizard } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

/**
 * If the app opens the steps of the setup in place of the start page. It is false until the role, the state and the
 * branding are known, and while the connection has a problem: the app then opens as usual, and nothing waits.
 */
export function useShouldOpenSetup(): boolean {
    const role = useCurrentRole()
    const wizard = useSetupWizardState()
    const { branding, isReady: isBrandingKnown } = useOrgBranding()
    const isConnected = useConnectionStateStore(s => s.state === 'hidden')
    const isRoleKnown = role.isReady && !role.isError
    return shouldOpenWizard({
        role: role.role,
        state: wizard.state,
        hasRow: wizard.hasRow,
        hasBranding: branding !== null,
        isSettled: isConnected && isRoleKnown && wizard.isReady && isBrandingKnown,
    })
}
