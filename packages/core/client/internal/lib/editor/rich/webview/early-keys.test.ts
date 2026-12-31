// @vitest-environment happy-dom
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import type { Editor } from '@tiptap/core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { PageConfig } from './messages'
import { startEditorPage } from './page'

const CONFIG: PageConfig = {
    placeholder: 'Write',
    editable: true,
    triggers: [],
    hasSubmitShortcut: false,
    hasLinkShortcut: false,
    variables: {},
    editorInstanceId: 'rich-1',
}

let page: ReturnType<typeof startEditorPage>

beforeEach(() => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    document.body.replaceChildren(root)
    page = startEditorPage({ root, post: () => {}, onError: vi.fn() })
})
afterEach(() => {
    page.destroy()
    vi.useRealTimers()
})

const send = (type: string, payload: unknown) =>
    page.receive(JSON.stringify(makeMessage('app', type, payload)))

function start(text: string, config: Partial<PageConfig> = {}): Editor {
    const content = { is: 'text', format: 'markdown', text }
    send('init', { generation: 1, config: { ...CONFIG, ...config }, content })
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector('.ProseMirror')
    if (!dom?.editor) throw new Error('the page has no editor')
    return dom.editor
}
const press = (editor: Editor, text: string) =>
    editor.view.dispatch(editor.state.tr.insertText(text))

test('the early keys come before the keys that the page got itself, and the caret stays after both', () => {
    const editor = start('Note')
    send('focus', 'end')
    press(editor, 'l')
    press(editor, 'o')
    send('typed', ' hel')
    expect(editor.getText()).toBe('Note hello')
    press(editor, '!')
    expect(editor.getText()).toBe('Note hello!')
})

test('with no key in the page, the caret is after the early keys', () => {
    const editor = start('Note')
    send('focus', 'end')
    send('typed', ' he')
    send('typed', 'llo')
    press(editor, '!')
    expect(editor.getText()).toBe('Note hello!')
})

test('an Enter in the early keys splits the paragraph', () => {
    const editor = start('Note')
    send('focus', 'end')
    press(editor, 'd')
    send('typed', ' a\n\nen')
    expect(editor.getHTML()).toBe('<p>Note a</p><p></p><p>end</p>')
})

test('an Enter in code is a line of the same code', () => {
    const code = start('```\none\n```')
    send('focus', 'end')
    send('typed', '\ntwo')
    expect(code.getText()).toBe('one\ntwo')
    expect(code.state.doc.firstChild?.type.name).toBe('codeBlock')
})

test('the early keys take the place of the selected text', () => {
    const editor = start('one two')
    editor.commands.setTextSelection({ from: 1, to: 4 })
    send('focus', 'keep')
    send('typed', 'six')
    expect(editor.getText()).toBe('six two')
})

test('a text that nobody can edit does not change', () => {
    const editor = start('Note', { editable: false })
    send('focus', 'end')
    send('typed', ' more')
    expect(editor.getText()).toBe('Note')
})
