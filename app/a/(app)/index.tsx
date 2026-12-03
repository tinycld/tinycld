import { GuestEmptyState } from '@tinycld/core/components/GuestEmptyState'
import { trace } from '@tinycld/core/lib/debug-trace'
import { useLandingRedirect } from '@tinycld/core/lib/landing-redirect'
import { APP_PREFIX, useOrgHref } from '@tinycld/core/lib/org-routes'
import { usePackagePrefetch } from '@tinycld/core/lib/route-prefetch'
import { useCurrentRole } from '@tinycld/core/lib/use-current-role'
import { useSortedPackagesResult } from '@tinycld/core/lib/use-sorted-packages'
import type { Href } from 'expo-router'
import { useLaunchTermsPrompt } from '~/lib/use-launch-terms-prompt'

export default function OrgIndex() {
    const { packages: sorted, isReady } = useSortedPackagesResult()
    const { isGuest } = useCurrentRole()
    const termsPrompt = useLaunchTermsPrompt()
    const orgHref = useOrgHref()
    const first = sorted[0]
    // Hold the redirect until the landing package's chunks are loaded, so its
    // screen and sidebar mount without a Suspense fallback (core/lib/route-prefetch.ts).
    const landingLoaded = usePackagePrefetch(isReady ? (first?.slug ?? 'settings') : null)

    trace('OrgIndex render', {
        sortedCount: sorted.length,
        slugs: sorted.map(p => p.slug),
        firstSlug: first?.slug ?? null,
        isReady,
    })

    // Access data now default-denies while loading, so an empty list can mean
    // "still loading" rather than "genuinely nothing". Wait for isReady before
    // deciding where to land — redirecting to settings prematurely would flash
    // then bounce to the real package once the registry/overrides arrive.
    const isDecided = isReady && landingLoaded && termsPrompt.isReady
    const target = isDecided
        ? orgIndexTarget(termsPrompt.href, first?.slug, isGuest, orgHref)
        : null
    useLandingRedirect(APP_PREFIX, target)

    // A guest with zero accessible packages is the expected state for a
    // share-link visitor, not a broken assembly: explain it instead of
    // silently dumping them into Settings with no way to understand why the
    // app looks empty.
    if (isDecided && !target) return <GuestEmptyState />
    return null
}

/**
 * Where the org root sends the reader: undecided package terms first, then the
 * first nav package. With no nav package to land on — a package-less shell, or
 * an org whose only contributors are settings-only — it is settings, rather
 * than a dead-end skeleton that surfaced as "Unmatched Route" after login. A
 * guest with nothing to open stays, to see the empty state.
 */
function orgIndexTarget(
    termsHref: Href | null,
    firstSlug: string | undefined,
    isGuest: boolean,
    orgHref: ReturnType<typeof useOrgHref>
): Href | null {
    if (termsHref) return termsHref
    if (firstSlug) return orgHref(firstSlug as never)
    if (isGuest) return null
    return orgHref('settings' as never)
}
