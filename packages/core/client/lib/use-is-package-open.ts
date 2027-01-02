import { usePackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { usePackages } from '@tinycld/core/client/lib/packages'

/**
 * Whether the app `slug`, its name in the manifest, is open for the person, live: as the rail and the slots of core have
 * it. Use it before you show what another app gives.
 *
 * `undefined` while the app does not know it, so show nothing then. `false` for an app that is not installed, that an owner
 * turned off (also for the owner), whose terms wait for the owner, or in which the person has no access. An owner and an
 * admin need no row of access. A guest with no row has only an app that takes shares (`core.guestShares`). The wait for
 * the apps that are turned off ends after a short time or a failed load, as in the navigation: a turned-off app then
 * gives `true`, until the app knows that it is turned off.
 *
 * With nobody signed in, as on a public page, no person and no turned-off app is known: it is `true` for each installed
 * app, except one with terms. It is no access control: the rules of the collections protect the data.
 */
export function useIsPackageOpen(slug: string): boolean | undefined {
    // The gate of the navigation: it says "loading" for what `useOpenPackages` only leaves out
    const gate = usePackageGate(slug)
    const isInstalled = usePackages().some(({ name }) => name === slug)
    if (!isInstalled) return false
    return gate === 'loading' ? undefined : gate === 'open'
}
