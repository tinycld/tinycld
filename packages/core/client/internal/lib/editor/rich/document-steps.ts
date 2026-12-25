import { type Editor, getHTMLFromFragment, type JSONContent } from '@tiptap/core'
import type { Node, Schema, Slice } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import { getEditorMarkdown } from './editor-markdown'
import type { Replaced } from './handle'
import { mentionsAsText } from './mention-node'
import type { EditorContentFormat } from './options'
import { unreadableDocument } from './unreadable-text'

/** The start of `RichEditorHandle`. The next editor of the same generation takes it over. */
export interface StartMemory {
    start: Node | null
}

export type DocumentSteps = ReturnType<typeof createDocumentSteps>

/** What the user put into the text since `start`, or null. A part that the user removed is not in it. */
export function typedSince(start: Node, now: Node): Slice | null {
    const from = start.content.findDiffStart(now.content)
    if (from === null) return null
    const end = start.content.findDiffEnd(now.content)
    if (end === null) return null
    // The two searches overlap when a letter comes two times, as in `ab` and `abb`
    const overlap = Math.max(0, from - Math.min(end.a, end.b))
    const to = end.b + overlap
    return to > from ? now.slice(from, to) : null
}

/** The document in another schema. That one can have no mention node, and it would then refuse the whole document. */
export const nodeFor = (schema: Schema, json: JSONContent): Node =>
    schema.nodeFromJSON(schema.nodes.tinycldMention ? json : mentionsAsText(json))

export function insertAtEnd(editor: Editor, slice: Slice) {
    const { tr } = editor.state
    tr.setSelection(Selection.atEnd(tr.doc)).replaceSelection(slice)
    editor.view.dispatch(tr)
}

/** The steps of `RichEditorHandle` for a Tiptap editor. The web and the page of the native editor use them. */
export function createDocumentSteps(editor: Editor, memory: StartMemory) {
    function start(): Node {
        const { start: node } = memory
        if (node === null) return editor.state.doc
        if (node.type.schema === editor.schema) return node
        return nodeFor(editor.schema, node.toJSON())
    }

    function write(format: EditorContentFormat, node: Node): string {
        return format === 'html'
            ? getHTMLFromFragment(node.content, editor.schema)
            : getEditorMarkdown(editor, node.toJSON())
    }

    function writeOrNull(format: EditorContentFormat, node: Node): string | null {
        try {
            return write(format, node)
        } catch {
            return null
        }
    }

    return {
        write,
        writeOrNull,
        start,
        markStart() {
            memory.start = editor.state.doc
        },
        replaceStart(html: string, format: EditorContentFormat, unreadable?: string): Replaced {
            const typed = typedSince(start(), editor.state.doc)
            // The unreadable text is the only block of its document
            if (typed && unreadable !== undefined) {
                return { text: null, hasTyped: true, isRefused: true }
            }
            // Not through the parser again: it can take some seconds, only to refuse the text one more time
            editor.commands.setContent(
                unreadable === undefined ? html : unreadableDocument(unreadable)
            )
            memory.start = editor.state.doc
            if (typed) insertAtEnd(editor, typed)
            else editor.commands.setTextSelection(editor.state.doc.content.size)
            return { text: writeOrNull(format, start()), hasTyped: typed !== null }
        },
    }
}
