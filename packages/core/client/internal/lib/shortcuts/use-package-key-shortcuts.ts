import { packages, slot } from 'ferrobase:packages'
import { navigation } from '@ferrobase/client/packages'
import { useQuery } from '@tanstack/react-query'
import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { type Shortcut, useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts'
import { isPageCovered } from '@tinycld/core/client/ui/overlay/front-layer'
import { useMemo } from 'react'
import { type PackageShortcut, packageKeyLoader } from './package-keys'

// In the order of the manifests, not of the user: a key then means the same for each person
const apps = navigation(packages).filter(entry => entry.href !== null)

const loadKeys = packageKeyLoader(slot('core.packageKey'), apps)

const NO_KEYS: PackageShortcut[] = []
const packageOf = (key: PackageShortcut) => key.package

const shortcutOf = ({ package: name, label, letter }: PackageShortcut): Shortcut => ({
    id: `core.package-key.${name}`,
    keys: `t ${letter}`,
    scope: 'global',
    group: 'Navigation',
    description: `Go to ${label}`,
    run: () => openPage(packageHref(name)),
    // A change of page closes a dialog or a sheet, and what the user typed in it is then lost
    when: () => !isPageCovered(),
})

/** The keys `t` then a letter, for each app that shows for this user and gives a letter. Only below `DataProvider`. */
export function usePackageKeyShortcuts(): void {
    const { data } = useQuery({
        queryKey: ['core', 'package-keys'],
        queryFn: loadKeys,
        // The files of a build do not change. One that did not come loads again on a mount and on focus of the window
        staleTime: query => (query.state.data?.isLost ? 0 : Number.POSITIVE_INFINITY),
        gcTime: Number.POSITIVE_INFINITY,
        networkMode: 'always',
    })
    const open = useOpenPackages(data?.keys ?? NO_KEYS, packageOf)
    const shortcuts = useMemo(() => open.map(shortcutOf), [open])
    useRegisterShortcuts(shortcuts)
}
