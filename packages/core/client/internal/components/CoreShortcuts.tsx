import { usePackageKeyShortcuts } from '@tinycld/core/client/internal/lib/shortcuts/use-package-key-shortcuts'
import {
    type Shortcut,
    useRegisterShortcuts,
    useShortcutHelpStore,
} from '@tinycld/core/client/lib/shortcuts'

const SHORTCUTS: Shortcut[] = [
    {
        id: 'core.help',
        // With Shift in the text: the matcher does not take a key with a modifier that the binding does not name
        keys: 'Shift+?',
        scope: 'global',
        group: 'Help',
        description: 'Show keyboard shortcuts',
        run: () => useShortcutHelpStore.getState().toggle(),
    },
]

/** The shortcuts of the app itself. The root layout mounts them one time. */
export function CoreShortcuts() {
    useRegisterShortcuts(SHORTCUTS)
    return null
}

/** The keys that open a package. The frame of a signed-in user mounts them: they follow what that user can open. */
export function PackageShortcuts() {
    usePackageKeyShortcuts()
    return null
}
