import type { Editor } from '@tiptap/core'
import { Fragment, Slice } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

/**
 * What the user typed before the page had the focus. The app sends it after the focus, so a key can already be in the
 * text then. The early ones go before it, to the place that the caret had at the focus.
 */
export function createEarlyKeys(editor: Editor) {
    let place: { from: number; to: number } | null = null

    const noteTransaction = ({ transaction: { mapping } }: { transaction: Transaction }) => {
        if (!place) return
        // Before a key at this place, and not after it
        place = { from: mapping.map(place.from, -1), to: mapping.map(place.to, -1) }
    }
    editor.on('transaction', noteTransaction)

    return {
        /** The host put the caret in the text. */
        mark() {
            const { from, to } = editor.state.selection
            place = { from, to }
        },
        insert(text: string) {
            // The text can be locked in the meantime
            if (!editor.isEditable) return
            const { from, to } = place ?? editor.state.selection
            place = null
            const { tr, doc, schema } = editor.state
            const lines = text.split('\n')
            const isCode = doc.resolve(from).parent.type.spec.code === true
            if (lines.length === 1 || isCode) tr.insertText(text, from, to)
            else {
                const blocks = lines.map(line =>
                    schema.nodes.paragraph.create(null, line ? schema.text(line) : null)
                )
                tr.replace(from, to, new Slice(Fragment.from(blocks), 1, 1))
            }
            editor.view.dispatch(tr.scrollIntoView())
        },
    }
}

export type EarlyKeys = ReturnType<typeof createEarlyKeys>
