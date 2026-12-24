import { groupByPackage } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'

/** The groups of a menu: those of core first, then in the order in which the user has the packages in the rail. */
export function usePackageGroups<T extends { pkg: string }>(items: readonly T[]) {
    const sorted = useSortedPackages()
    const labels = new Map(sorted.map(entry => [entry.package, entry.label]))
    labels.set(CORE_PKG_SLUG, 'General')
    const names = sorted.map(entry => entry.package)
    return groupByPackage(items, names).map(([pkg, group]) => ({
        pkg,
        // A package with no page of its own has no label here
        label: labels.get(pkg) ?? pkg,
        items: group,
    }))
}
