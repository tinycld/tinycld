import type { Editor } from '@tiptap/core'
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

function isRightToLeft(view: EditorView): boolean {
    const { node } = view.domAtPos(view.state.selection.head)
    const element = node instanceof Element ? node : node.parentElement
    return element !== null && getComputedStyle(element).direction === 'rtl'
}

/**
 * Stops an arrow key that has no place to go in the text. On Android, a web view gives such a key to the next view on that
 * side of the screen: the editor loses the focus, and the next keys go into another input or nowhere. Call it after the
 * editor and its lists, which can use the key.
 */
export function stopLostArrow(editor: Editor, event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || !editor.isEditable) return
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
    const { state, view } = editor
    const { doc, selection } = state
    const isCaret = selection instanceof TextSelection
    if (selection instanceof AllSelection || (isCaret && !selection.empty)) return
    const first = Selection.atStart(doc)
    const last = Selection.atEnd(doc)
    const isAtStart = selection.from <= first.from
    const isAtEnd = selection.to >= last.to

    // In the first line, the browser moves the caret to its start, but not beside the box of a task
    const isOutOfLine = (edge: Selection, side: 'up' | 'down') =>
        isCaret && selection.$head.sameParent(edge.$head) && view.endOfTextblock(side)
    const stopAt = (edge: Selection) => {
        event.preventDefault()
        if (isCaret && !selection.eq(edge)) {
            view.dispatch(state.tr.setSelection(edge).scrollIntoView())
        }
    }

    if (event.key === 'ArrowUp') {
        if (isAtStart || isOutOfLine(first, 'up')) stopAt(first)
    } else if (event.key === 'ArrowDown') {
        if (isAtEnd || isOutOfLine(last, 'down')) stopAt(last)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!isAtStart && !isAtEnd) return
        const isBack = (event.key === 'ArrowLeft') !== isRightToLeft(view)
        if (isBack ? isAtStart : isAtEnd) event.preventDefault()
    }
}
