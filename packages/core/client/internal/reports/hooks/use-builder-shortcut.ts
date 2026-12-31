import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { isListLayerOnTop } from '@tinycld/core/client/ui/overlay/layer-stack'
import type { ButtonShortcut } from '@tinycld/core/client/ui/shortcut-button'
import { panelSurface } from '../lib/panel-surface'

/**
 * The key of a button of the builder. On a phone the panel is a sheet, which has the `modal` scope. Beside or over the
 * report it is a drawer, which pushes no scope of its own, so the builder's `compose` scope holds its keys. A single
 * letter is text in an input; a key with `$mod` works there too.
 */
export function useBuilderShortcut(keys: string): ButtonShortcut {
    const surface = panelSurface(useBreakpoint())
    const hasMod = keys.startsWith('$mod')
    return {
        keys,
        scope: surface === 'sheet' ? 'modal' : 'compose',
        allowInInputs: hasMod,
        // A person types a letter in an open list to find an item
        isHeld: hasMod ? undefined : isListLayerOnTop,
    }
}
