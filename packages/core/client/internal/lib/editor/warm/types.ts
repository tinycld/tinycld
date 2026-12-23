import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import type { EditorResult } from '@tinycld/core/client/lib/editor/types'
import type { SurfaceId } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'

/** `displaced`: another surface takes the editor. `unmounted`: the surface goes away, or shows another record. */
export type LeaveReason = 'displaced' | 'unmounted'

/** The first text, when it is not the one of the options. */
export type EditorStart = Pick<UseRichEditorOptions, 'initialContent' | 'contentFormat'>

export interface WarmEditorLease {
    /** False only with no provider above. */
    isWarm: boolean
    /** The editor is loaded. A surface that takes it before that shows its read view and waits. */
    ready: boolean
    /** The surface that has the editor, or null when nobody edits. */
    holder: SurfaceId | null
    /** Takes the editor, also from another surface. For the holder it changes nothing, and it keeps the typed text. */
    acquire(start?: EditorStart): void
    release(): void
    /** The editor, only while this surface has it and it is built for this surface. Without it, show the read view. */
    result: EditorResult | null
    /** Another number for each surface that takes the editor or gives it back. */
    generation: number
}
