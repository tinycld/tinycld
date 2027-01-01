import { slot } from 'ferrobase:packages'
import { useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import { useIsWaitOver } from '@tinycld/core/client/internal/lib/start-wait'
import { useTermsFacts } from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useHiddenNames } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { type NavPackage, usePackages, useSortedPackages } from '@tinycld/core/client/lib/packages'
import type { PackageGrant } from '@tinycld/core/shared/internal/lib/package-access'
import { useCallback, useMemo } from 'react'

/**
 * Why a package does not show: the app does not know yet, the owner turned it off, the user has no access to it, or its
 * terms are not accepted.
 */
export type PackageGate = 'open' | 'loading' | 'hidden' | 'denied' | 'terms'

interface GateFacts {
    hidden: ReadonlySet<string>
    /** False while the names in `hidden` can still come. */
    hiddenReady: boolean
    /** The level of the user in the package. Null while the app does not know it. */
    access: PackageGrant | null
    /** The package has things that a person can share with a guest: it gives to the slot `core.guestShares`. */
    takesShares: boolean
    pendingTerms: ReadonlySet<string>
    /** False while the app does not know if the terms of the package are accepted. */
    termsReady: boolean
    /** The package has terms that the owner must accept. */
    declaresTerms: boolean
}

/** The one answer to "may this package show". It is no access control: the rules of the collections protect the data. */
export function gateOf(name: string, facts: GateFacts): PackageGate {
    // Core is no app. Without its settings, nobody could show an app again.
    if (name === 'core') return 'open'
    if (!facts.hiddenReady) return 'loading'
    if (facts.hidden.has(name)) return 'hidden'
    if (facts.access === null) return 'loading'
    // Before the terms: an acceptance gives this user nothing. After `hidden`: a change of the access shows no hidden app.
    if (facts.access === 'none' || (facts.access === 'shared' && !facts.takesShares)) {
        return 'denied'
    }
    if (!facts.declaresTerms) return 'open'
    if (!facts.termsReady) return 'loading'
    return facts.pendingTerms.has(name) ? 'terms' : 'open'
}

/** A function that gives the gate of each package. It is a new one only when an answer can change. */
export function useGateOf(): (name: string) => PackageGate {
    const { hidden, isReady, isError } = useHiddenNames()
    const hiddenReady = useIsWaitOver({ isReady, isError })
    const terms = useTermsFacts()
    const { hasUser, state: accessState, grantIn } = useAccessFacts()
    const takingShares = useMemo(
        () => new Set(slot('core.guestShares').map(entry => entry.package)),
        []
    )
    return useCallback(
        (name: string) => {
            const userLevel = () => (accessState === 'ready' ? grantIn(name) : null)
            return gateOf(name, {
                takesShares: takingShares.has(name),
                hidden,
                hiddenReady,
                // With no limit of time, as the terms. With no user, such as in the help of the setup, no level counts
                access: hasUser ? userLevel() : 'full',
                pendingTerms: terms.pending,
                // With no limit of time, unlike the hidden apps: nobody may use an app before its terms are accepted
                termsReady: !terms.unknown.has(name),
                declaresTerms: terms.declared.has(name),
            })
        },
        [hidden, hiddenReady, terms, hasUser, accessState, grantIn, takingShares]
    )
}

/** False for a package that is open only for what people shared: a guest with no row has no settings in it. */
export function useHasPackageSettings(): (name: string) => boolean {
    const { grantIn } = useAccessFacts()
    // Core has no row, and its account screens are for each user
    return useCallback((name: string) => name === 'core' || grantIn(name) !== 'shared', [grantIn])
}

/** The gate of one package, live. It is `open` for null, a page of the app itself. */
export function usePackageGate(name: string | null): PackageGate {
    const gate = useGateOf()
    return name === null ? 'open' : gate(name)
}

/** The names of the installed packages that do not show now, also while the app does not know it yet. */
export function useClosedPackages(): ReadonlySet<string> {
    const gate = useGateOf()
    const installed = usePackages()
    return useMemo(
        () => new Set(installed.map(({ name }) => name).filter(name => gate(name) !== 'open')),
        [installed, gate]
    )
}

/**
 * The entries whose package shows. Each list that has something of a package uses it: apps, screens, search results.
 * `nameOf` gives the name of the package. Write it outside the component, so that the result stays the same list.
 */
export function useOpenPackages<T>(entries: readonly T[], nameOf: (entry: T) => string): T[] {
    const gate = useGateOf()
    return useMemo(
        () => entries.filter(entry => gate(nameOf(entry)) === 'open'),
        [entries, nameOf, gate]
    )
}

const nameOfApp = (app: NavPackage) => app.package

/** The apps of the rail, the tab bar and the start page, in the order of the user. */
export const useOpenApps = (): NavPackage[] => useOpenPackages(useSortedPackages(), nameOfApp)

/**
 * False while a list of `useOpenPackages` misses an app only because the hidden apps, the access or the terms are not
 * known. After the wait of the start it is true, also when an app stays closed because one of the last two is not known.
 */
export function useAreAppsKnown(): boolean {
    const { isReady, isError } = useHiddenNames()
    const terms = useTermsFacts()
    const isHiddenOver = useIsWaitOver({ isReady, isError })
    const areTermsOver = useIsWaitOver({
        isReady: terms.unknown.size === 0,
        isError: terms.failed.size === terms.unknown.size,
    })
    const { state } = useAccessFacts()
    const isAccessOver = useIsWaitOver({ isReady: state === 'ready', isError: state === 'failed' })
    // With only core, there is nothing to wait for
    const hasPackages = usePackages().some(({ name }) => name !== 'core')
    return (isHiddenOver && areTermsOver && isAccessOver) || !hasPackages
}
