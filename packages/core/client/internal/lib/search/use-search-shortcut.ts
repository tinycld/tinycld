import { useOpenSearch } from '@tinycld/core/client/internal/lib/search/use-open-search'
import { type Shortcut, useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts'
import { useMemo } from 'react'

function shortcutsOf(openSearch: () => void): Shortcut[] {
    const search: Shortcut = {
        id: 'core.search',
        keys: '/',
        scope: 'global',
        group: 'General',
        description: 'Search across packages',
        run: openSearch,
    }
    // Some keyboards, such as the German one, type a / with Shift. The matcher does not take a key with a modifier that
    // the binding does not name.
    return [search, { ...search, id: 'core.search.shift', keys: 'Shift+/', isUnlisted: true }]
}

/** A / opens the search, except in a text field. */
export function useSearchShortcut(): void {
    const { openSearch } = useOpenSearch()
    useRegisterShortcuts(useMemo(() => shortcutsOf(openSearch), [openSearch]))
}
