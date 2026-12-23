import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import { type Shortcut, useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts'

const SEARCH: Shortcut = {
    id: 'core.help-search',
    keys: '$mod+/',
    scope: 'global',
    // Not `Help`: the list of the shortcuts leaves that group out
    group: 'General',
    description: 'Search the help',
    // Also while the user types in an editor
    allowInInputs: true,
    run: () => useHelpSearchStore.getState().toggle(),
}

const SHORTCUTS: Shortcut[] = [
    SEARCH,
    // Some keyboards, such as the German one, type a / with Shift. The matcher does not take a key with a modifier that
    // the binding does not name.
    { ...SEARCH, id: 'core.help-search.shift', keys: '$mod+Shift+/', isUnlisted: true },
]

/** ⌘/ opens and closes the search of the help. The shell of the signed-in app mounts it one time. */
export function useHelpSearchShortcut(): void {
    useRegisterShortcuts(SHORTCUTS)
}
