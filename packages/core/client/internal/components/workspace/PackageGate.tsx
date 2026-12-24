import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { usePackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { activePackageFromPathname, appHref } from '@tinycld/core/client/lib/org-routes'
import { urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { type Href, Navigator } from 'one'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface PackageGateProps {
    /** Null for a page of the app itself, which is always open. */
    name: string | null
    children: ReactNode
}

/** Mounts something of a package only while the package may show. Otherwise it says why it does not. */
export function PackageGate({ name, children }: PackageGateProps) {
    const gate = usePackageGate(name)
    const isClosed = gate === 'hidden' || gate === 'terms'
    return (
        <>
            {/* The owner can close the page that the user reads. The region is there before its text, because a screen
                reader can miss one that comes with the text. */}
            <View accessibilityLiveRegion="polite" className={isClosed ? 'flex-1' : ''}>
                <TurnedOffApp isVisible={gate === 'hidden'} />
                <TermsNotAccepted isVisible={gate === 'terms'} />
            </View>
            {gate === 'loading' ? <LoadingState /> : null}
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

function TurnedOffApp({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View testID="app-turned-off" className="flex-1 items-center justify-center p-5">
            <Text accessibilityRole="header" className="pb-2 text-lg text-muted-foreground">
                This app is turned off.
            </Text>
            <WayOut label="Go to the start page" href={appHref('')} />
            <AppsLink />
        </View>
    )
}

function TermsNotAccepted({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View testID="pkg-terms-waiting" className="flex-1 items-center justify-center p-5">
            <Text
                accessibilityRole="header"
                className="pb-2 text-center text-lg text-muted-foreground"
            >
                The owner must accept the terms of this app first.
            </Text>
            <WayOut label="Go to the start page" href={appHref('')} />
        </View>
    )
}

/** Only the owner can turn the app on again. */
function AppsLink() {
    const { isOwner } = useCurrentRole()
    if (!isOwner) return null
    return <WayOut label="Choose the apps that show" href={appHref('settings/apps')} />
}

function WayOut({ label, href }: { label: string; href: Href }) {
    return (
        <PressableLink href={href} className="min-h-11 justify-center rounded-md px-3">
            <Text className="text-base font-semibold text-link">{label}</Text>
        </PressableLink>
    )
}
