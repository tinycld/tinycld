import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { RecoveryCodesPanel } from '@tinycld/core/components/settings/security/RecoveryCodesPanel'
import { SignInScreen } from '@tinycld/core/components/workspace/SignInScreen'
import { EnrollStep } from '@tinycld/core/components/workspace/sign-in/EnrollStep'
import { MfaStep } from '@tinycld/core/components/workspace/sign-in/MfaStep'
import {
    StartingScreen,
    UnreachableScreen,
} from '@tinycld/core/components/workspace/sign-in/StartScreens'
import { useAuth, usePendingStep } from '@tinycld/core/lib/auth'
import { appHref, CONNECT_HREF } from '@tinycld/core/lib/org-routes'
import { useNeedsSetup } from '@tinycld/core/lib/setup/use-needs-setup'
import { endEnrolment, useEnrolmentStore } from '@tinycld/core/lib/stores/enrolment-store'
import { useServerAddress } from '@tinycld/core/lib/use-server-address'
import { Redirect } from 'one'
import type { ComponentType, ReactNode } from 'react'

const SCREENS = {
    noServer: () => <Redirect href={CONNECT_HREF} />,
    setup: () => <Redirect href={appHref('setup')} />,
    starting: StartingScreen,
    unreachable: UnreachableScreen,
    code: MfaStep,
    enroll: EnrollStep,
    recoveryCodes: RecoveryCodesScreen,
    signIn: SignInScreen,
} satisfies Record<string, ComponentType>

/** The screen that must show in place of the app, or null when the app is open. */
function useGateScreen(): keyof typeof SCREENS | null {
    const { isLoggedIn, isInitializing, problem } = useAuth({ throwIfAnon: false })
    const address = useServerAddress()
    const pendingStep = usePendingStep()
    const isEnrolling = useEnrolmentStore(state => state.isEnrolling)
    const needsSetup = useNeedsSetup({ isEnabled: !isLoggedIn })

    if (address === null) return 'noServer'
    if (isLoggedIn) return isEnrolling ? 'recoveryCodes' : null
    if (problem === 'unreachable') return 'unreachable'
    if (isInitializing) return 'starting'
    if (pendingStep !== null) return pendingStep === 'mfa_verify' ? 'code' : 'enroll'
    // Nobody can sign in to a server that has no owner yet
    return needsSetup ? 'setup' : 'signIn'
}

/**
 * Shows `children` to a signed-in user, and the sign-in to all others. The address stays the same, so the user is on
 * the page of the link after the sign-in.
 */
export function AuthGate({ children }: { children: ReactNode }) {
    const screen = useGateScreen()
    if (screen === null) return children
    const Screen = SCREENS[screen]
    return <Screen />
}

function RecoveryCodesScreen() {
    const codes = useEnrolmentStore(state => state.recoveryCodes)
    if (codes.length === 0) return <StartingScreen />
    return (
        <PreAuthCard title="Two-step verification is on">
            <RecoveryCodesPanel codes={codes} doneLabel="Continue" onDone={endEnrolment} />
        </PreAuthCard>
    )
}
