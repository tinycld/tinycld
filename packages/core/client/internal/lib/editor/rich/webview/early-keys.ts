import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'

/** Not `commands.keyboardShortcut`, which loses the selection and the marks that the handler of the key sets. */
function pressEnter({ view }: Editor) {
    const enter = new KeyboardEvent('keydown', { key: 'Enter' })
    view.someProp('handleKeyDown', handle => handle(view, enter))
}

/**
 * What the user typed before the page had the focus. The app sends it after the focus, so a key can already be in the
 * text then. The early ones go before it, to the place that the caret had at the focus.
 */
export function createEarlyKeys(editor: Editor) {
    let place: { from: number; to: number } | null = null

    const noteTransaction = ({ transaction }: { transaction: Transaction }) => {
        if (!place || !transaction.docChanged) return
        const { pos, deletedAcross } = transaction.mapping.mapResult(place.from, -1)
        if (deletedAcross) {
            // An edit of another person replaces the whole document. Yjs puts the selection back, and knows no other place
            const { from, to } = transaction.selection
            place = { from, to }
        } else {
            // Before a key at this place, and not after it. That key took the place of the selected text
            place = { from: pos, to: pos }
        }
    }
    editor.on('transaction', noteTransaction)

    /** In one step, and with no move of the caret: the keyboard can be in a word that it writes after this place. */
    function insertLine(line: string, from: number, to: number): number {
        const tr = editor.state.tr.insertText(line, from, to)
        editor.view.dispatch(tr.scrollIntoView())
        return tr.mapping.map(to)
    }

    /** Each Enter is the one of the editor: a new item in a list, a new line in code. */
    function insertLines(lines: string[], from: number, to: number): number {
        const { selection } = editor.state
        let caret = selection.to
        const follow = ({ transaction }: { transaction: Transaction }) => {
            caret = transaction.mapping.map(caret)
        }
        editor.on('transaction', follow)
        // The page got keys itself, and the caret is behind them
        const isBehind = selection.from !== from || selection.to !== to
        if (isBehind) editor.commands.setTextSelection({ from, to })
        for (const [i, line] of lines.entries()) {
            if (i > 0) pressEnter(editor)
            if (line) editor.view.dispatch(editor.state.tr.insertText(line))
        }
        editor.off('transaction', follow)
        const end = editor.state.selection.to
        // Else the caret is where the last Enter or letter left it, which can be in the block after a code
        if (isBehind) editor.commands.setTextSelection(caret)
        editor.commands.scrollIntoView()
        return end
    }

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
            const lines = text.split('\n')
            const end =
                lines.length === 1 ? insertLine(text, from, to) : insertLines(lines, from, to)
            // The app can send the rest later
            place = { from: end, to: end }
        },
    }
}

export type EarlyKeys = ReturnType<typeof createEarlyKeys>
