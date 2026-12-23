import { type ClientPackageEntry, packages } from 'ferrobase:packages'
import { navigation } from '@ferrobase/client/packages'
import { orderPackages } from '@tinycld/core/client/internal/lib/package-order'
import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { type ComponentType, useMemo } from 'react'

declare module 'ferrobase:packages' {
    interface ClientTypes {
        settingsComponent: ComponentType
    }
}

export type InstalledPackage = ClientPackageEntry

/** A package with an entry in the rail and the tab bar. */
export interface NavPackage {
    readonly package: string
    readonly label: string
    readonly icon: string
    /** The start page of the package. */
    readonly href: string
}

// The list is fixed in the build
const sorted: readonly NavPackage[] = navigation(packages).flatMap(entry =>
    entry.href === null ? [] : [{ ...entry, href: entry.href }]
)

/** Each installed package. Read it to know if a peer is there; never name a package in the code of core. */
export const usePackages = (): readonly InstalledPackage[] => packages

/**
 * The packages of the rail and the tab bar, in the order of the signed-in user. Until that order is there, the default
 * one. It works only below `DataProvider`.
 */
export function useSortedPackages(): readonly NavPackage[] {
    const { names } = useSavedPackageOrder()
    return useMemo(() => orderPackages(sorted, names), [names])
}
