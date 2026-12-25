import type { Editor } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import { NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state'

/**
 * The web view ends the selection and takes the focus from the page in one call, so the two come together. A person who
 * moves the caret and then opens a menu needs longer.
 */
const TOGETHER_MS = 100

/** What the user does in the text comes with one of these. */
const USER_EVENTS = ['pointerdown', 'touchstart', 'keydown', 'beforeinput', 'compositionstart']

/**
 * The same text or node after a change beside it. Null after a change in it: a command would then be for a text that the
 * user did not select.
 */
function afterChange(selection: Selection, { mapping }: Transaction, doc: Node): Selection | null {
    let { from, to } = selection
    let isChanged = false
    for (const map of mapping.maps) {
        map.forEach((start, end) => {
            if (start < to && end > from) isChanged = true
        })
        from = map.map(from, 1)
        to = map.map(to, -1)
    }
    if (isChanged || from >= to) return null
    if (selection instanceof NodeSelection) return NodeSelection.create(doc, from)
    if (!(selection instanceof TextSelection)) return null
    const isForward = selection.anchor < selection.head
    return TextSelection.create(doc, isForward ? from : to, isForward ? to : from)
}

/**
 * If Chromium can have put this caret there, when it ended the selection. A caret at another place is one that the user
 * chose: the browser puts the caret of a touch after the `pointerdown`, so no listener of the touch can tell them apart.
 */
function isCaretOfLoss(last: Selection, caret: Selection): boolean {
    // After an image that ends the text, the caret is at a place with no text (`GapCursor`)
    if (caret.from === last.to) return true
    if (last instanceof TextSelection) return false
    // An image, or all of the text, can end where no caret can be: it goes into the block on one side
    return [1, -1].some(side => Selection.findFrom(last.$to, side, true)?.from === caret.from)
}

/**
 * The selection of before a menu or a dialog. Android ends a selection when its web view loses the focus: it puts the
 * caret at the end (`dropFocus` in SelectionPopupControllerImpl.java of Chromium), and then sends the `blur` of the window
 * (`onFocusChanged` in ViewEventSinkImpl.java). The command from the menu is for the text that was selected.
 */
export function createKeptSelection(editor: Editor, onChange: () => void) {
    let kept: Selection | null = null
    let current = editor.state.selection
    /** A selection that ended a moment ago, before the `blur` that can come with it. */
    let ended: Selection | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let isWindowLost = false

    function setEnded(selection: Selection | null) {
        clearTimeout(timer)
        ended = selection
        if (selection) timer = setTimeout(() => setEnded(null), TOGETHER_MS)
    }

    function forget() {
        kept = null
        setEnded(null)
    }

    function drop() {
        const hadKept = kept !== null
        forget()
        if (hadKept) onChange()
    }

    const contentAt = (doc: Node, { from, to }: Selection) =>
        JSON.stringify(doc.slice(from, to).toJSON())

    function noteTransaction({ transaction }: { transaction: Transaction }) {
        const last = current
        current = editor.state.selection
        if (transaction.docChanged) {
            kept &&= afterChange(kept, transaction, editor.state.doc)
            setEnded(ended && afterChange(ended, transaction, editor.state.doc))
            return
        }
        if (!transaction.selectionSet) return
        // The web view did it, and `kept` has the selection of before
        if (isWindowLost && current.empty) return
        kept = null
        setEnded(current.empty && !last.empty && isCaretOfLoss(last, current) ? last : null)
    }

    const noteBlur = () => {
        isWindowLost = true
        kept = current.empty ? (ended ?? kept) : current
        setEnded(null)
        if (kept) onChange()
    }
    const noteFocus = () => {
        isWindowLost = false
    }
    const noteUser = () => {
        isWindowLost = false
        drop()
    }

    editor.on('transaction', noteTransaction)
    window.addEventListener('blur', noteBlur)
    window.addEventListener('focus', noteFocus)
    // First of all, because a listener of the editor can stop the event
    for (const type of USER_EVENTS) window.addEventListener(type, noteUser, true)

    return {
        /** Before a command of the app. */
        putBack() {
            const selection = kept
            drop()
            if (selection) editor.view.dispatch(editor.state.tr.setSelection(selection))
        },
        /** The app chose another caret or another text. */
        drop,
        /** What the user selected, also while the web view shows a caret in its place. */
        selection: () => kept ?? editor.state.selection,
        /** What another editor of the same text takes over. */
        snapshot: () => kept && { selection: kept, content: contentAt(editor.state.doc, kept) },
        restore({ selection, content }: { selection: Selection; content: string }) {
            const { doc } = editor.state
            // The new editor can have other nodes for the same text, and the places are then other ones
            if (selection.to > doc.content.size || contentAt(doc, selection) !== content) return
            kept = Selection.fromJSON(doc, selection.toJSON())
            isWindowLost = true
            onChange()
        },
        stop() {
            // No `onChange`: the editor ends
            forget()
            window.removeEventListener('blur', noteBlur)
            window.removeEventListener('focus', noteFocus)
            for (const type of USER_EVENTS) window.removeEventListener(type, noteUser, true)
        },
    }
}

export type KeptSelection = ReturnType<typeof createKeptSelection>
