import { TermsGate } from '@tinycld/core/client/internal/components/package-terms/TermsGate'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ClosedApp, WayOut } from '@tinycld/core/client/internal/components/workspace/ClosedApp'
import {
    type PackageGate as PackageGateState,
    usePackageGate,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { retryMissingAccess, useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import {
    retryMissingTerms,
    useAppName,
    useTermsFacts,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { activePackageFromPathname, appHref } from '@tinycld/core/client/lib/org-routes'
import { urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Navigator } from 'one'
import type { ReactNode } from 'react'
import { View } from 'react-native'

interface PackageGateProps {
    /** Null for a page of the app itself, which is always open. */
    name: string | null
    children: ReactNode
}

/** Mounts something of a package only while the package may show. Otherwise it says why it does not. */
export function PackageGate({ name, children }: PackageGateProps) {
    const gate = usePackageGate(name)
    const isClosed = gate === 'hidden' || gate === 'denied' || gate === 'terms'
    return (
        <>
            {/* The owner can close the page that the user reads. The region is there before its text, because a screen
                reader can miss one that comes with the text. */}
            <View accessibilityLiveRegion="polite" className={isClosed ? 'flex-1' : ''}>
                <ClosedReason name={name} gate={gate} />
            </View>
            <WaitingApp name={name} gate={gate} />
            {gate === 'open' ? children : null}
        </>
    )
}

/** `PackageGate` for the page of the address. */
export function PageGate({ children }: { children: ReactNode }) {
    // The state that `Slot` draws, and not `useUrl`: that one changes after the page, so the page of a closed package
    // would mount one time
    const { state } = Navigator.useContext()
    const name = activePackageFromPathname(urlFromState(state).pathname)
    return <PackageGate name={name}>{children}</PackageGate>
}

function ClosedReason({ name, gate }: { name: string | null; gate: PackageGateState }) {
    if (name === null) return null
    if (gate === 'terms') return <TermsGate name={name} />
    if (gate === 'denied') return <AccessDenied name={name} />
    if (gate !== 'hidden') return null
    return (
        <ClosedApp testID="app-turned-off" text="This app is turned off.">
            <AppsLink />
        </ClosedApp>
    )
}

function WaitingApp({ name, gate }: { name: string | null; gate: PackageGateState }) {
    if (name === null || gate !== 'loading') return null
    return <UnknownApp name={name} />
}

function AccessDenied({ name }: { name: string }) {
    const label = useAppName(name)
    return (
        <ClosedApp
            testID="pkg-access-denied"
            text={`You do not have access to ${label}.`}
            detail="An owner or an admin can give you access in Settings → Members. A link that somebody shares with you still works."
        />
    )
}

/**
 * What shows while the gate of a package is `loading`. The hidden apps have a limit of time. The terms and the access
 * have none, so only one of their reads can fail here.
 */
export function UnknownApp({ name }: { name: string }) {
    const { failed } = useTermsFacts()
    const access = useAccessFacts()
    return (
        <LoadingOrFailure
            testID="app-failure"
            what="page"
            isError={failed.has(name) || access.state === 'failed'}
            onRetry={retryUnknownApp}
        />
    )
}

const retryUnknownApp = () => Promise.all([retryMissingTerms(), retryMissingAccess()])

/** Only the owner can turn the app on again. */
function AppsLink() {
    const { isOwner } = useCurrentRole()
    if (!isOwner) return null
    return <WayOut label="Choose the apps that show" href={appHref('settings/apps')} />
}
