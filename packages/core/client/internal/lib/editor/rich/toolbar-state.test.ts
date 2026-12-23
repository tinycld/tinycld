// @vitest-environment happy-dom
import { Editor } from '@tiptap/core'
import { expect, onTestFinished, test } from 'vitest'
import { buildRichEditorExtensions } from './extensions'
import { richToolbarStateOf } from './toolbar-state'

function mount(markdown: string) {
    const editor = new Editor({
        extensions: buildRichEditorExtensions(),
        content: markdown,
        contentType: 'markdown',
    })
    onTestFinished(() => editor.destroy())
    return editor
}

test.each([
    ['# One', 1],
    ['## Two', 2],
    ['###### Six', 6],
    ['plain paragraph', null],
])('the heading level of %s', (markdown, level) => {
    const editor = mount(markdown)
    editor.commands.setTextSelection(3)
    expect(richToolbarStateOf(editor).activeHeadingLevel).toBe(level)
})

test('the state follows the caret', () => {
    const editor = mount('## Scope\n\nplain [link](https://example.com)')
    editor.commands.setTextSelection(3)
    expect(richToolbarStateOf(editor)).toMatchObject({ activeHeadingLevel: 2, currentLink: null })

    editor.commands.setTextSelection(editor.state.doc.content.size - 2)
    expect(richToolbarStateOf(editor)).toMatchObject({
        activeHeadingLevel: null,
        isLinkActive: true,
        currentLink: 'https://example.com',
        isEmpty: false,
    })
})

test('without an editor nothing is active', () => {
    expect(richToolbarStateOf(null)).toMatchObject({ isBoldActive: false, isEmpty: true })
})
