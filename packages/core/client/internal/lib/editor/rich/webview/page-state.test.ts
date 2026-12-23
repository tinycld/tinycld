// @vitest-environment happy-dom
import { deriveToolbarState } from '@tinycld/core/client/lib/editor/derive-toolbar-state'
import { expect, test } from 'vitest'
import { makeEditor } from '../markdown-test-editor'
import { richToolbarStateOf } from '../toolbar-state'
import { pageStateOf } from './page-state'

// `toolbar-state.test.ts` tests each value. Here: the host reads the same from the message as the web does.
test.each([
    ['', 1],
    ['## Heading', 3],
    ['**bold** *text*', 3],
    ['- one\n- two', 3],
    ['1. one', 3],
    ['> `code`', 3],
    ['[label](https://example.com)', 3],
])('the host gets the state of the toolbar of %j', (markdown, caret) => {
    const editor = makeEditor(markdown)
    editor.commands.setTextSelection(caret)
    const message = JSON.parse(JSON.stringify(pageStateOf(editor, 4)))
    expect(deriveToolbarState(message)).toMatchObject(richToolbarStateOf(editor))
    expect(message).toMatchObject({ generation: 4, isReady: true })
})

test('the state has the focus', () => {
    const editor = makeEditor('some words')
    document.body.append(editor.view.dom)
    expect(pageStateOf(editor, 1).isFocused).toBe(false)
    editor.view.dom.focus()
    expect(pageStateOf(editor, 1).isFocused).toBe(true)
})
