/** What a feature needs of the one editor of the app. `LazyEditor` does the rest. */

export {
    type DraftStore,
    dropSurfaceDraft,
    useDraft,
} from '@tinycld/core/client/internal/lib/editor/warm/draft-store'
export { useDraftStore } from '@tinycld/core/client/internal/lib/editor/warm/editor-singleton'
export { useEditorNeeded } from '@tinycld/core/client/internal/lib/editor/warm/use-editor-needed'
export type { SurfaceId } from '@tinycld/core/client/internal/lib/editor/warm/warm-editor-store'
