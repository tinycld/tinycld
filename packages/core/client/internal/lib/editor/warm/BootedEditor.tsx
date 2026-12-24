import type { RichEditorResult } from '@tinycld/core/client/internal/lib/editor/rich/handle'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
// Not from `rich/index`: only this file, which loads later, may bring the editor library in
import { useRichEditor } from '@tinycld/core/client/internal/lib/editor/rich/use-rich-editor'
import { type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { Platform, View } from 'react-native'
import type { BuiltEditorStore } from './built-editor'
import type { SurfaceOptions } from './surface-options'
import type { WarmEditorStore } from './warm-editor-store'

export interface BuiltEditor {
    result: RichEditorResult
    /** The generation of `result`. */
    generation: number
    /** False while the page of the native editor still has the editor before, and when it stopped. */
    isReady: boolean
}

export interface BootedEditorProps {
    store: WarmEditorStore
    options: SurfaceOptions
    built: BuiltEditorStore
}

// Not editable, so that the Tab key does not stop at an editor that nobody sees
const PARKED: UseRichEditorOptions = { editable: false }

/** The one editor. `editor-singleton.tsx` loads this file when the first section needs an editor. */
export function BootedEditor({ store, options, built }: BootedEditorProps) {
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
    useEffect(() => {
        store.setReady(isReady)
        built.set({ result, generation, isReady })
    }, [store, built, result, isReady, generation])

    return (
        <ParkedEditor isVisible={isParked} isStarted={isReady}>
            <result.EditorComponent />
        </ParkedEditor>
    )
}

interface ParkedEditorProps {
    isVisible: boolean
    /** The page has its editor. */
    isStarted: boolean
    children: ReactNode
}

/**
 * The place of the editor while nobody edits. It has a real size outside the screen, because the page of the native
 * editor does not start with no size. A surface that has the editor shows it itself, and two places at the same time
 * would leave an empty box in one of them.
 *
 * On Android, the page then goes out of the drawing. A web view outside the screen can still take the focus: when an
 * input of another screen goes away, Android gives the focus to the web view, and the keyboard stays open.
 */
function ParkedEditor({ isVisible, isStarted, children }: ParkedEditorProps) {
    if (!isVisible) return null
    const display = isStarted && Platform.OS === 'android' ? 'none' : 'flex'
    return (
        <View
            style={{ display, position: 'absolute', left: -10000, top: 0, width: 320, height: 200 }}
            pointerEvents="none"
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            {children}
        </View>
    )
}
