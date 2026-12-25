import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import type { ButtonShortcut } from '@tinycld/core/client/ui/shortcut-button'
import { panelSurface } from '../lib/panel-surface'

/**
 * The shortcut of a button of the builder. Beside the report the panel is part of the screen; over it, the drawer or the
 * sheet puts its own `modal` scope on top, and a key of another scope is dead there.
 */
export function useBuilderShortcut(keys: string): ButtonShortcut {
    const surface = panelSurface(useBreakpoint())
    return { keys, scope: surface === 'inline' ? 'compose' : 'modal', allowInInputs: true }
}
