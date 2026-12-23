import type { EditorHandle } from '@tinycld/core/client/lib/editor/types'

/**
 * Writes content into an editor, also one that is not ready: the editor keeps it
 * until then. The return is a cleanup, so that a caller can use it in an effect.
 */
export function setContentWhenReady(editor: EditorHandle, content: string): () => void {
    editor.setContent(content)
    return () => {}
}
