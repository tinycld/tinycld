import type { Editor } from '@tiptap/core'

// What the host asks of the editor in a page. Each page of a native editor uses these, and the web uses `focusEditor`.

/** `keep`: where the caret is. A point is in the coordinates of the viewport. */
export type FocusPosition = 'start' | 'end' | 'keep' | { x: number; y: number }

export function readFocusPosition(payload: unknown): FocusPosition {
    if (payload === 'start' || payload === 'end' || payload === 'keep') return payload
    if (typeof payload === 'object' && payload !== null && 'x' in payload && 'y' in payload) {
        const { x, y } = payload
        if (typeof x === 'number' && typeof y === 'number') return { x, y }
    }
    return 'end'
}

/** Puts the caret in the editor. A press beside the text has no position in it, and gives the end. */
export function focusEditor(editor: Editor, payload: unknown): void {
    const position = readFocusPosition(payload)
    const { view } = editor
    // The `focus` command of Tiptap comes a frame later, and it does nothing when the view is new on the page
    view.dom.focus({ preventScroll: true })
    if (position === 'keep') {
        editor.commands.focus()
        return
    }
    if (typeof position === 'string') {
        editor.chain().focus(position).run()
        return
    }
    const pressed = view.posAtCoords({ left: position.x, top: position.y })
    if (pressed) editor.chain().focus().setTextSelection(pressed.pos).run()
    else editor.chain().focus('end').run()
}

export function readKeyboardInset(payload: unknown): number | null {
    if (typeof payload !== 'object' || payload === null || !('bottom' in payload)) return null
    const { bottom } = payload
    return typeof bottom === 'number' && bottom >= 0 ? bottom : null
}

/** The next editor of the page starts with it, because the keyboard can still be open then. */
let lastInset = 0

/** Makes room for the keyboard below the text, and keeps the caret above it when the page scrolls. */
export function applyKeyboardInset(editor: Editor, bottom: number): void {
    lastInset = bottom
    const edges = { top: 0, right: 0, bottom, left: 0 }
    editor.setOptions({
        editorProps: {
            ...editor.options.editorProps,
            scrollThreshold: edges,
            scrollMargin: edges,
        },
    })
    const dom = editorDom(editor)
    if (dom) dom.style.paddingBottom = `${bottom}px`
}

/** `editor.view` throws until the editor is on the page. */
function editorDom(editor: Editor): HTMLElement | null {
    try {
        return editor.view.dom
    } catch {
        return document.querySelector<HTMLElement>('.ProseMirror')
    }
}

export function reapplyKeyboardInset(editor: Editor): void {
    if (lastInset > 0) applyKeyboardInset(editor, lastInset)
}
