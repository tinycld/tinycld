import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
// Not from `rich/index`: only this file, which loads later, may bring the editor library in
import { useRichEditor } from '@tinycld/core/client/internal/lib/editor/rich/use-rich-editor'
import type { EditorResult } from '@tinycld/core/client/lib/editor/types'
import type { WarmEditorStore } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import type { SurfaceOptions } from './surface-options'

export interface BuiltEditor {
    /** The store that it was built for. Each user has another one. */
    store: WarmEditorStore
    result: EditorResult
    /** The generation that `result` is built for, or null while it is still the one before. */
    generation: number | null
}

export interface BootedEditorProps {
    store: WarmEditorStore
    options: SurfaceOptions
    onChange: (editor: BuiltEditor) => void
}

// Not editable, so that the Tab key does not stop at an editor that nobody sees
const PARKED: UseRichEditorOptions = { editable: false }

/** The one editor. `editor-singleton.tsx` loads this file when the first section needs an editor. */
export function BootedEditor({ store, options, onChange }: BootedEditorProps) {
    const { holder, generation } = useSyncExternalStore(store.subscribe, store.getSnapshot)
    const ofHolder = useSyncExternalStore(options.subscribe, options.current)
    const isParked = holder === null
    const result = useRichEditor({
        ...(isParked ? PARKED : ofHolder),
        generation,
        // The surface puts the caret where the user pressed
        autofocus: false,
    })

    const isReady = result.isReady ?? true
    const builtFor = isReady ? generation : null
    useEffect(() => {
        store.setReady(isReady)
        onChange({ store, result, generation: builtFor })
    }, [store, result, isReady, builtFor, onChange])

    return (
        <ParkedEditor isVisible={isParked}>
            <result.EditorComponent />
        </ParkedEditor>
    )
}

/**
 * The place of the editor while nobody edits. It has a real size outside the screen, because the page of the native
 * editor does not start with no size. A surface that has the editor shows it itself, and two places at the same time
 * would leave an empty box in one of them.
 */
function ParkedEditor({ isVisible, children }: { isVisible: boolean; children: ReactNode }) {
    if (!isVisible) return null
    return (
        <View
            style={{ position: 'absolute', left: -10000, top: 0, width: 320, height: 200 }}
            pointerEvents="none"
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            {children}
        </View>
    )
}
