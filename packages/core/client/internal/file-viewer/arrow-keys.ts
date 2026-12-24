import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts/use-register'
import { useLayerActive } from '@tinycld/core/client/ui/overlay/escape'
import { topLayer } from '@tinycld/core/client/ui/overlay/layer-stack'
import { type RefObject, useMemo, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

interface Neighbors {
    onPrevious?: () => void
    onNext?: () => void
}

/**
 * The arrow keys go to the file before and after this one. For the content of the dialog, which has the keys then. `viewer`
 * is the place of the file.
 */
export function useNeighborKeys(
    { onPrevious, onNext }: Neighbors,
    viewer: RefObject<ViewInstance | null>
): void {
    const isLayerActive = useLayerActive()
    const latest = useRef({ onPrevious, onNext, isLayerActive })
    latest.current = { onPrevious, onNext, isLayerActive }
    const shortcuts = useMemo(() => {
        const toNeighbor = (
            keys: string,
            description: string,
            side: keyof Neighbors
        ): Shortcut => ({
            id: `core.preview.${side}`,
            keys,
            scope: 'modal',
            group: 'File preview',
            description,
            // False gives the key to the browser, for example at the last file
            when: () =>
                latest.current.isLayerActive &&
                latest.current[side] !== undefined &&
                isNothingAbove() &&
                areArrowsFree(viewer.current as unknown as Element | null),
            run: () => latest.current[side]?.(),
        })
        return [
            toNeighbor('ArrowLeft', 'Previous file', 'onPrevious'),
            toNeighbor('ArrowRight', 'Next file', 'onNext'),
        ]
    }, [viewer])
    useRegisterShortcuts(shortcuts)
}

/**
 * False while a menu, a popover or a drawer is open above the viewer: they push no shortcut scope, so the keys of the
 * viewer would still work. Another dialog or sheet has a scope of its own, which turns off the keys of the viewer.
 */
const isNothingAbove = (): boolean => topLayer()?.isModal !== false

/**
 * False when the arrow keys move in a video or an audio, or change a selection of text in `viewer`. A selection on the page
 * behind the viewer stays while the viewer is open, and counts for nothing. A field is no case for this: the shortcuts
 * already leave its keys alone.
 */
export function areArrowsFree(viewer: Element | null): boolean {
    if (Platform.OS !== 'web') return true
    if (document.activeElement instanceof HTMLMediaElement) return false
    const selection = document.getSelection()
    if (viewer === null || selection === null || selection.isCollapsed) return true
    return !viewer.contains(selection.anchorNode) && !viewer.contains(selection.focusNode)
}
