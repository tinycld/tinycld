import { groupByPackage } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'

const nameOf = ({ pkg }: { pkg: string }) => pkg

/**
 * The groups of a menu: those of core first, then in the order in which the user has the packages in the rail. An app that
 * is turned off gives no choice. Until the hidden apps are known, for 2 seconds at most, the menu has the choices of core.
 * After a failed read, or with no answer in that time, it has the choices of each app, also of one that is turned off: as
 * in the rail, and a rule of such an app works.
 */
export function usePackageGroups<T extends { pkg: string }>(all: readonly T[]) {
    const items = useOpenPackages(all, nameOf)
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
