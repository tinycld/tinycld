import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { searchPackages } from '@tinycld/core/client/internal/lib/search/registry'
import { useSearchPaletteStore } from '@tinycld/core/client/internal/lib/stores/search-palette-store'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import type { SearchPackage } from '@tinycld/core/shared/internal/lib/search/build-sections'
import { useCallback } from 'react'

const nameOf = ({ name }: SearchPackage) => name

/** The packages that give a search and that show now. */
export const useOpenSearchPackages = () => useOpenPackages(searchPackages, nameOf)

/** Opens the search, with the package of the page as a chip. `canSearch` is false when no package gives a search. */
export function useOpenSearch() {
    const packages = useOpenSearchPackages()
    const activePackage = useActivePackage()
    const open = useSearchPaletteStore(state => state.open)
    const chip = packages.some(({ name }) => name === activePackage) ? activePackage : null
    const openSearch = useCallback(() => open(chip), [open, chip])
    return { canSearch: packages.length > 0, openSearch }
}
