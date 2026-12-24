import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts/use-register'
import { useLayerActive } from '@tinycld/core/client/ui/overlay/escape'
import { useMemo, useRef } from 'react'
import { Platform } from 'react-native'

interface Neighbors {
    onPrevious?: () => void
    onNext?: () => void
}

/** The arrow keys go to the file before and after this one. For the content of the dialog, which has the keys then. */
export function useNeighborKeys({ onPrevious, onNext }: Neighbors): void {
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
                areArrowsFree(),
            run: () => latest.current[side]?.(),
        })
        return [
            toNeighbor('ArrowLeft', 'Previous file', 'onPrevious'),
            toNeighbor('ArrowRight', 'Next file', 'onNext'),
        ]
    }, [])
    useRegisterShortcuts(shortcuts)
}

/** False when the arrow keys move in a video or an audio, or change a selection of text. A field is no case for this:
 * the shortcuts already leave its keys alone. */
export function areArrowsFree(): boolean {
    if (Platform.OS !== 'web') return true
    if (document.activeElement instanceof HTMLMediaElement) return false
    return document.getSelection()?.isCollapsed ?? true
}
