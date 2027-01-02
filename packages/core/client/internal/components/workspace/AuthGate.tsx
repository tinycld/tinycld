import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { RecoveryCodesPanel } from '@tinycld/core/client/internal/components/settings/security/RecoveryCodesPanel'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'
import { SignInScreen } from '@tinycld/core/client/internal/components/workspace/SignInScreen'
import { EnrollStep } from '@tinycld/core/client/internal/components/workspace/sign-in/EnrollStep'
import { MfaStep } from '@tinycld/core/client/internal/components/workspace/sign-in/MfaStep'
import {
    StartingScreen,
    UnreachableScreen,
} from '@tinycld/core/client/internal/components/workspace/sign-in/StartScreens'
import { KeepPlaces } from '@tinycld/core/client/internal/lib/forget-route-params'
import { movePage } from '@tinycld/core/client/internal/lib/page-moves'
import { useNeedsSetup } from '@tinycld/core/client/internal/lib/setup/use-needs-setup'
import { SIGNED_IN_PAGES } from '@tinycld/core/client/internal/lib/signed-in-pages-router'
import {
    endEnrolment,
    useEnrolmentStore,
} from '@tinycld/core/client/internal/lib/stores/enrolment-store'
import { usePathOnlyAtSignOut } from '@tinycld/core/client/internal/lib/use-path-only-at-sign-out'
import { usePlaceOfAnother } from '@tinycld/core/client/internal/lib/use-place-of-another'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { useAuth, usePendingStep } from '@tinycld/core/client/lib/auth'
import { appHref, CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { Redirect, useNavigationContainerRef } from 'one'
import { type ComponentType, type ReactNode, useEffect, useRef } from 'react'
import { Platform } from 'react-native'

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
    const mustSignInAgain = useEnrolmentStore(state => state.mustSignInAgain)
    const needsSetup = useNeedsSetup({ isEnabled: !isLoggedIn })

    if (address === null) return 'noServer'
    if (isLoggedIn) return isEnrolling ? 'recoveryCodes' : null
    // Before each screen of the sign-in: the server never gives these codes again
    if (mustSignInAgain) return 'recoveryCodes'
    if (problem === 'unreachable') return 'unreachable'
    if (isInitializing) return 'starting'
    if (pendingStep !== null) return pendingStep === 'mfa_verify' ? 'code' : 'enroll'
    // Nobody can sign in to a server that has no owner yet
    return needsSetup ? 'setup' : 'signIn'
}

/** In place of the pages while the place on the screen is of another person. */
function ToLanding({
    container,
    onArrive,
}: {
    container: ReturnType<typeof useNavigationContainerRef>
    onArrive: () => void
}) {
    const arrive = useRef(onArrive)
    arrive.current = onArrive
    // A new root state, and not a replace of the page: "back" must not show the pages of the other person
    useEffect(() => {
        if (Platform.OS === 'web') {
            // A new root state alone is not enough: a navigator that mounts reads the address of the browser
            void movePage(appHref(''), 'replace').then(() => arrive.current())
            return
        }
        container.resetRoot({ routes: [{ name: SIGNED_IN_PAGES }] } as never)
        arrive.current()
    }, [container])
    return <StartingScreen />
}

/**
 * Shows `children` to a signed-in user, and the sign-in to all others. The path stays the same, so the same person is
 * on the page of the link after the sign-in, and another person goes to the landing page. At a load with no session,
 * the query and the `#` part stay too.
 */
export function AuthGate({ children }: { children: ReactNode }) {
    return (
        <WithSession>
            <Gate>{children}</Gate>
        </WithSession>
    )
}

function Gate({ children }: { children: ReactNode }) {
    const screen = useGateScreen()
    const container = useNavigationContainerRef()
    usePathOnlyAtSignOut(container, screen)
    const address = useServerAddress()
    const { user } = useAuth({ throwIfAnon: false })
    const { isElsewhere, arrive } = usePlaceOfAnother(screen, user ? `${address} ${user.id}` : null)
    if (isElsewhere) return <ToLanding container={container} onArrive={arrive} />
    if (screen === null) return <KeepPlaces container={container}>{children}</KeepPlaces>
    const Screen = SCREENS[screen]
    return <Screen />
}

const SIGN_IN_AGAIN =
    'This device did not keep your sign-in. Save these codes first, and then sign in again.'

function RecoveryCodesScreen() {
    const codes = useEnrolmentStore(state => state.recoveryCodes)
    const mustSignInAgain = useEnrolmentStore(state => state.mustSignInAgain)
    if (codes.length === 0) return <StartingScreen />
    const notice = mustSignInAgain ? SIGN_IN_AGAIN : null
    const doneLabel = mustSignInAgain ? 'Sign in again' : 'Continue'
    return (
        <PreAuthCard title="Two-step verification is on">
            <FormMessage testID="sign-in-again" tone="info" text={notice} />
            <RecoveryCodesPanel
                codes={codes}
                doneLabel={doneLabel}
                onDone={endEnrolment}
                isOnOwnPage
            />
        </PreAuthCard>
    )
}
