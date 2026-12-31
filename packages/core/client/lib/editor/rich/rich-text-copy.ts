// "Save a copy" of a document of the rich text editor of core. It needs no DOM and no editor on the screen, so it works
// also on native and after the page of the document went away.
import { getEditorMarkdown } from '@tinycld/core/client/internal/lib/editor/rich/editor-markdown'
import { buildRichEditorExtensions } from '@tinycld/core/client/internal/lib/editor/rich/extensions'
import { MentionNode } from '@tinycld/core/client/internal/lib/editor/rich/mention-node'
import type { DocumentRoomOptions } from '@tinycld/core/client/lib/realtime/types'
import { Editor } from '@tiptap/core'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'

/**
 * The `getCopy` of `useDocumentRoom` for a document of `useRichEditor`: a Markdown file of what the editor shows.
 * `field` is the `collab.field` of the editor, and `title` gives the name of the file.
 *
 *     useDocumentRoom(page.body, { title: page.title, getCopy: richTextCopy('prosemirror', page.title) })
 */
export function richTextCopy(
    field: string,
    title?: string
): NonNullable<DocumentRoomOptions['getCopy']> {
    return doc => {
        const editor = new Editor({
            element: null,
            // The default is an empty HTML text, which needs a DOM to be read
            content: { type: 'doc' },
            // The mention node is only in an editor that offers mentions, and another document has none
            extensions: [...buildRichEditorExtensions(), MentionNode.configure({ triggerIds: [] })],
        })
        try {
            const stored = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(field))
            // Through the schema, for the values that the document does not store. A node that the schema does not know
            // is an error, and not a copy with a part missing
            const source = editor.schema.nodeFromJSON(stored).toJSON()
            return {
                bytes: new TextEncoder().encode(getEditorMarkdown(editor, source)),
                fileName: `${fileNameOf(title)}.md`,
                mimeType: 'text/markdown',
            }
        } finally {
            editor.destroy()
        }
    }
}

// `saveFile` refuses a path
const fileNameOf = (title: string | undefined) => title?.replace(/[/\\]/g, ' ').trim() || 'Document'
