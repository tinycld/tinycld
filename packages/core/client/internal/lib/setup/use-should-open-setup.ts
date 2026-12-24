import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import { shouldOpenWizard } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { useIsWaitOver } from '@tinycld/core/client/internal/lib/start-wait'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

/** How long the start of an owner or an admin waits to know if the setup opens. */
export const SETUP_WAIT_MS = 10_000

interface WaitFacts {
    isRoleKnown: boolean
    /** One of the reads failed. */
    isError: boolean
}

/**
 * True when the start does not wait for the setup any more. Until the role came, the limit is the short one of the start:
 * the connection for the records can stay shut. The role comes through that connection, so after it the other reads come
 * too, and a short limit would only take the setup away from an owner with a slow network.
 */
export function useIsSetupWaitOver({ isRoleKnown, isError }: WaitFacts): boolean {
    const isStartOver = useIsWaitOver({ isReady: false, isError })
    const isLate = useIsAfter(SETUP_WAIT_MS)
    return isError || isLate || (isStartOver && !isRoleKnown)
}

/**
 * If the app opens the steps of the setup in place of the start page. Undefined while nobody knows it: the start page then
 * waits. After a failed read, and while the connection has a problem, it is false: the app opens as usual.
 */
export function useShouldOpenSetup(): boolean | undefined {
    const role = useCurrentRole()
    const wizard = useSetupWizardState()
    const { branding, ...brandingRead } = useOrgBranding()
    const isConnected = useConnectionStateStore(s => s.state === 'hidden')
    const isRoleKnown = role.isReady && !role.isError
    const isError = role.isError || wizard.isError || brandingRead.isError
    const isWaitOver = useIsSetupWaitOver({ isRoleKnown, isError })
    // Only an owner and an admin can save the setup, so nobody else waits for it
    if (!isConnected || (isRoleKnown && !role.isAdmin)) return false
    const isSettled = isRoleKnown && wizard.isReady && brandingRead.isReady
    if (!isSettled && !isWaitOver) return undefined
    return shouldOpenWizard({
        role: role.role,
        state: wizard.state,
        hasRow: wizard.hasRow,
        hasBranding: branding !== null,
        isSettled,
    })
}
