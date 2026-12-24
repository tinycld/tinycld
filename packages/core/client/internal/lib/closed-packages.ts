import { useIsWaitOver } from '@tinycld/core/client/internal/lib/start-wait'
import { useTermsFacts } from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useHiddenNames } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { type NavPackage, usePackages, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useCallback, useMemo } from 'react'

/** Why a package does not show: the app does not know yet, the owner turned it off, or its terms are not accepted. */
export type PackageGate = 'open' | 'loading' | 'hidden' | 'terms'

interface GateFacts {
    hidden: ReadonlySet<string>
    /** False while the names in `hidden` can still come. */
    hiddenReady: boolean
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
    if (!facts.declaresTerms) return 'open'
    if (!facts.termsReady) return 'loading'
    return facts.pendingTerms.has(name) ? 'terms' : 'open'
}

/** A function that gives the gate of each package. It is a new one only when an answer can change. */
export function useGateOf(): (name: string) => PackageGate {
    const { hidden, isReady, isError } = useHiddenNames()
    const hiddenReady = useIsWaitOver({ isReady, isError })
    const terms = useTermsFacts()
    return useCallback(
        (name: string) =>
            gateOf(name, {
                hidden,
                hiddenReady,
                pendingTerms: terms.pending,
                // With no limit of time, unlike the hidden apps: nobody may use an app before its terms are accepted
                termsReady: !terms.unknown.has(name),
                declaresTerms: terms.declared.has(name),
            }),
        [hidden, hiddenReady, terms]
    )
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
 * False while a list of `useOpenPackages` misses an app only because the hidden apps or the terms are not known. After the
 * wait of the start it is true, also when an app whose terms are not known stays closed.
 */
export function useAreAppsKnown(): boolean {
    const { isReady, isError } = useHiddenNames()
    const terms = useTermsFacts()
    const isHiddenOver = useIsWaitOver({ isReady, isError })
    const areTermsOver = useIsWaitOver({
        isReady: terms.unknown.size === 0,
        isError: terms.failed.size === terms.unknown.size,
    })
    // With only core, there is nothing to wait for
    const hasPackages = usePackages().some(({ name }) => name !== 'core')
    return (isHiddenOver && areTermsOver) || !hasPackages
}
