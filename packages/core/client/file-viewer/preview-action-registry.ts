import type { PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { registerParts } from '@tinycld/core/client/internal/file-viewer/previews-store'

/** It runs in the render of the preview, so it is a hook and can call other hooks. */
export type PreviewActionFactory = () => PreviewAction

/**
 * Adds a button to each preview. Call it at the top of a client module of the package. With the same `id` two times, the
 * last call wins, and the button keeps the place of the first one. The preview calls the hook: a screen that opens the
 * preview does nothing for it.
 */
export function registerPreviewAction(id: string, factory: PreviewActionFactory): void {
    registerParts(({ actions }) => actions.set(id, factory))
}
