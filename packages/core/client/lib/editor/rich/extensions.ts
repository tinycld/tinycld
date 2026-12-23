/**
 * The parts of the rich text editor for an editor that a feature builds itself, with a node of its own. The web editor of
 * the feature and its page for native import this file, so it reaches nothing of React Native.
 */

export { getEditorMarkdown } from '@tinycld/core/client/internal/lib/editor/rich/editor-markdown'
export type {
    BuildRichEditorExtensionsOptions,
    RichEditorCollabOptions,
} from '@tinycld/core/client/internal/lib/editor/rich/extensions'
export { buildRichEditorExtensions } from '@tinycld/core/client/internal/lib/editor/rich/extensions'
/** The image node of core. Extend it for `imageNode`, so that the Markdown of an image is read in the same way. */
export { MarkdownImage as EditorImage } from '@tinycld/core/client/internal/lib/editor/rich/markdown-readers'
