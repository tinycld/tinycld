// @vitest-environment happy-dom
import { buildRichEditorExtensions } from '@tinycld/core/client/internal/lib/editor/rich/extensions'
import { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
    applyKeyboardInset,
    focusEditor,
    readFocusPosition,
    readKeyboardInset,
    reapplyKeyboardInset,
} from './host-commands'

let editor: Editor

function newEditor() {
    const element = document.createElement('div')
    document.body.replaceChildren(element)
    const content = '<p>hello world</p>'
    return new Editor({ element, extensions: buildRichEditorExtensions(), content })
}

beforeEach(() => {
    editor = newEditor()
})

afterEach(() => {
    applyKeyboardInset(editor, 0)
    editor.destroy()
})

describe('focus', () => {
    it.each([
        ['start', 'start'],
        ['keep', 'keep'],
        [
            { x: 3, y: 4 },
            { x: 3, y: 4 },
        ],
        [{ x: 'a' }, 'end'],
        [undefined, 'end'],
    ])('reads %j', (payload, position) => {
        expect(readFocusPosition(payload)).toEqual(position)
    })

    it('puts the caret at an end of the text, or leaves it', () => {
        const last = editor.state.doc.content.size - 1
        focusEditor(editor, 'start')
        expect(editor.state.selection.from).toBe(1)
        focusEditor(editor, 'end')
        expect(editor.state.selection.from).toBe(last)
        editor.commands.setTextSelection(4)
        editor.view.dom.blur()
        focusEditor(editor, 'keep')
        expect(editor.state.selection.from).toBe(4)
        expect(editor.isFocused).toBe(true)
    })

    it('puts the caret at the end for a press beside the text', () => {
        // happy-dom has no layout, so no point is in the text
        focusEditor(editor, { x: -100, y: -100 })
        expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1)
    })
})

describe('the room for the keyboard', () => {
    it('reads a number that is not below zero', () => {
        expect(readKeyboardInset({ bottom: 310 })).toBe(310)
        expect(readKeyboardInset({ bottom: -1 })).toBeNull()
        expect(readKeyboardInset({})).toBeNull()
        expect(readKeyboardInset(null)).toBeNull()
    })

    it('is below the text, and the next editor has it too', () => {
        applyKeyboardInset(editor, 310)
        expect(editor.view.dom.style.paddingBottom).toBe('310px')
        const edges = { top: 0, right: 0, bottom: 310, left: 0 }
        expect(editor.options.editorProps?.scrollMargin).toEqual(edges)
        editor.destroy()
        editor = newEditor()
        reapplyKeyboardInset(editor)
        expect(editor.view.dom.style.paddingBottom).toBe('310px')
    })
})
