import type { EditorCommands } from '@tinycld/core/client/lib/editor/types'
import type { Editor } from '@tiptap/core'

/** The commands of a toolbar, for a Tiptap editor. The web and the page of the native editor use them. */
export function commandsOf(editor: Editor): EditorCommands {
    const chain = () => (editor.isDestroyed ? null : editor.chain().focus())
    return {
        toggleBold: () => chain()?.toggleBold().run(),
        toggleItalic: () => chain()?.toggleItalic().run(),
        toggleUnderline: () => chain()?.toggleUnderline().run(),
        toggleBulletList: () => chain()?.toggleBulletList().run(),
        toggleOrderedList: () => chain()?.toggleOrderedList().run(),
        toggleBlockquote: () => chain()?.toggleBlockquote().run(),
        toggleHeading: level =>
            chain()
                ?.toggleHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 })
                .run(),
        toggleCode: () => chain()?.toggleCode().run(),
        toggleCodeBlock: () => chain()?.toggleCodeBlock().run(),
        // With the caret in a link and no selection, the mark alone would leave the link as it is
        setLink: href => chain()?.extendMarkRange('link').setLink({ href }).run(),
        removeLink: () => chain()?.unsetLink().run(),
        insertImage: (src, alt) => chain()?.setImage({ src, alt }).run(),
        insertImageAt: (src, pos, alt) => {
            // The image was uploaded first, and the text can be shorter now
            const at = Math.min(Math.max(pos, 0), editor.state.doc.content.size)
            chain()?.insertContentAt(at, { type: 'image', attrs: { src, alt } }).run()
        },
        undo: () => chain()?.undo().run(),
        redo: () => chain()?.redo().run(),
    }
}
