/** The one editor of the app. The surfaces lend it to one another. `LazyEditor` does that for most of them. */

export {
    createDraftStore,
    type DraftStore,
    dropSurfaceDraft,
    useDraft,
} from '@tinycld/core/client/internal/lib/editor/warm/draft-store'
export {
    EditorSingletonProvider,
    type EditorSingletonValue,
    useDraftStore,
    useEditorSingleton,
} from '@tinycld/core/client/internal/lib/editor/warm/editor-singleton'
export type {
    EditorStart,
    LeaveReason,
    WarmEditorLease,
} from '@tinycld/core/client/internal/lib/editor/warm/types'
export { useEditorNeeded } from '@tinycld/core/client/internal/lib/editor/warm/use-editor-needed'
export { useWarmEditor } from '@tinycld/core/client/internal/lib/editor/warm/use-warm-editor'
export {
    createWarmEditorStore,
    type SurfaceId,
    type WarmEditorStore,
    type WarmSnapshot,
} from './warm-editor-store'
