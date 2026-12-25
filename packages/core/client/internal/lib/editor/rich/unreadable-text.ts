/**
 * A Markdown that the editor cannot read, as the only block of the document. It is in the document and not beside it, so
 * it is still there when another editor or a new page takes the document over.
 */
import { type JSONContent, Node } from '@tiptap/core'
import type { Node as DocumentNode } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { UNREADABLE, UNREADABLE_CLASS } from './unreadable-json'

const NOTICE = 'This text is too complex to edit here.'

/** Nobody can change the document. */
export const isUnreadable = (doc: DocumentNode) => doc.firstChild?.type.name === UNREADABLE

/** The Markdown as it came, or null for another document. */
export function unreadableMarkdown({ content }: JSONContent): string | null {
    const [first] = content ?? []
    return first?.type === UNREADABLE ? first.attrs?.markdown : null
}

/** The document for a Markdown that another editor could not read. */
export const unreadableDocument = (markdown: string): JSONContent => ({
    type: 'doc',
    content: [{ type: UNREADABLE, attrs: { markdown } }],
})

/** It has no `parseHTML`: a copied HTML must not make one. */
export const UnreadableText = Node.create({
    name: UNREADABLE,
    group: 'block',
    atom: true,
    selectable: false,
    addAttributes: () => ({ markdown: { default: '', rendered: false } }),
    renderHTML: ({ node }) => [
        'div',
        { class: UNREADABLE_CLASS },
        ['p', { role: 'note' }, NOTICE],
        ['pre', node.attrs.markdown],
    ],
    renderText: ({ node }) => node.attrs.markdown,
    addProseMirrorPlugins: () => [
        new Plugin({
            props: { editable: ({ doc }) => !isUnreadable(doc) },
            // A command of the toolbar needs no key press. `setContent` gives this mark to a whole new document.
            filterTransaction: (transaction, { doc }) =>
                !transaction.docChanged ||
                !isUnreadable(doc) ||
                transaction.getMeta('preventUpdate') !== undefined,
        }),
    ],
})
