import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'

interface Place {
    from: number
    to: number
}

/** Not `commands.keyboardShortcut`, which loses the selection and the marks that the handler of the key sets. */
function pressEnter({ view }: Editor) {
    const enter = new KeyboardEvent('keydown', { key: 'Enter' })
    view.someProp('handleKeyDown', handle => handle(view, enter))
}

/** Types at the selection, as a keyboard does. Each Enter is the one of the editor: a new item in a list. */
function typeText(editor: Editor, text: string) {
    for (const [i, line] of text.split('\n').entries()) {
        if (i > 0) pressEnter(editor)
        if (line) editor.view.dispatch(editor.state.tr.insertText(line).scrollIntoView())
    }
}

/**
 * A place that can have text. A selected line or image, and a caret between two blocks, are at no text: a paragraph then
 * takes the place of what was selected, and of nothing else.
 */
function placeInText(editor: Editor, place: Place): Place {
    const { doc, schema, selection, tr } = editor.state
    const { from, to } = place
    const [$from, $to] = [doc.resolve(from), doc.resolve(to)]
    if ($from.parent.inlineContent) return place
    // A key of the page that took the place of a selected line made a paragraph, and the caret is behind that key. After
    // a deletion, the caret is at the start of the next text, which is not the place
    const { $from: $caret } = selection
    const caretStart = $caret.start()
    const isFirstThere = caretStart > from && caretStart - from === $caret.depth - $from.depth
    if (from === to && isFirstThere && $caret.parentOffset > 0)
        return { from: caretStart, to: caretStart }
    const { paragraph } = schema.nodes
    const canHaveText =
        $from.sameParent($to) && $from.parent.canReplaceWith($from.index(), $to.index(), paragraph)
    // Behind what the user selected since, which stays
    if (!canHaveText) return { from: selection.to, to: selection.to }
    editor.view.dispatch(tr.replaceWith(from, to, paragraph.create()))
    return { from: from + 1, to: from + 1 }
}

/**
 * What the user typed before the page had the focus. The app sends it after the focus, so a key can already be in the
 * text then. The early ones go before it, to the place that the caret had at the focus.
 */
export function createEarlyKeys(editor: Editor) {
    /** Null until the first focus. */
    let place: Place | null = null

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

    /** The page got keys itself, and the caret is behind them. */
    function typeBefore({ from, to }: Place, text: string): number {
        const { selection, tr } = editor.state
        if (!text.includes('\n')) {
            // In one step, and with no move of the caret: the keyboard can be in a word that it writes after this place
            tr.insertText(text, from, to)
            editor.view.dispatch(tr.scrollIntoView())
            return tr.mapping.map(to)
        }
        let caret = selection.to
        const follow = ({ transaction }: { transaction: Transaction }) => {
            caret = transaction.mapping.map(caret)
        }
        editor.on('transaction', follow)
        editor.commands.setTextSelection({ from, to })
        typeText(editor, text)
        editor.off('transaction', follow)
        const end = editor.state.selection.to
        editor.commands.setTextSelection(caret)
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
            const { selection } = editor.state
            let end: number
            if (!place || (place.from === selection.from && place.to === selection.to)) {
                typeText(editor, text)
                end = editor.state.selection.to
            } else {
                end = typeBefore(placeInText(editor, place), text)
            }
            // The app can send the rest later
            place = { from: end, to: end }
        },
    }
}

export type EarlyKeys = ReturnType<typeof createEarlyKeys>
