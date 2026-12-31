// @vitest-environment happy-dom
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { encodeUpdate, YJS_UPDATE } from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import type { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import type { PageConfig, PageContent } from './messages'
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
    vi.restoreAllMocks()
    vi.useRealTimers()
})

const send = (type: string, payload: unknown) =>
    page.receive(JSON.stringify(makeMessage('app', type, payload)))

const start = (text: string, config?: Partial<PageConfig>) =>
    startWith({ is: 'text', format: 'markdown', text }, config)

function startWith(content: PageContent, config: Partial<PageConfig> = {}): Editor {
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

test('an Enter in a list is a new item, and the keys of the page stay behind it', () => {
    const editor = start('- one')
    send('focus', 'end')
    press(editor, 'o')
    send('typed', ' a\ntw')
    expect(editor.getHTML()).toMatch(/<li><p>one a<\/p><\/li><li><p>two<\/p><\/li>/)
    press(editor, '!')
    expect(editor.getText()).toContain('two!')
})

test('three times Enter at the end of code leaves the code, as on a keyboard', () => {
    const editor = start('```\na\n```')
    send('focus', 'end')
    send('typed', '\n\n\nb')
    press(editor, 'c')
    send('typed', 'd')
    const { doc } = editor.state
    expect(doc.child(0).type.name).toBe('codeBlock')
    expect(doc.child(0).textContent).toBe('a')
    expect(doc.child(1).type.name).toBe('paragraph')
    // The caret goes with the text: the next key is there too, and the rest of the early keys before it
    expect(doc.child(1).textContent).toBe('bdc')
})

test('an Enter with a selected line across the page keeps that line', () => {
    const editor = start('one\n\n---\n\ntwo')
    editor.commands.setNodeSelection(5)
    expect(editor.isActive('horizontalRule')).toBe(true)
    send('focus', 'keep')
    const warned = vi.spyOn(console, 'warn')
    send('typed', '\nabc')
    // ProseMirror warns of a caret at a place with no text
    expect(warned).not.toHaveBeenCalled()
    press(editor, 'd')
    expect(editor.getHTML()).toBe('<p>one</p><hr><p>abcd</p><p>two</p>')
})

test('early keys take the place of all the text, and the next key comes behind them', () => {
    const editor = start('one\n\ntwo')
    editor.commands.selectAll()
    send('focus', 'keep')
    send('typed', 'x')
    press(editor, 'z')
    send('typed', 'y')
    expect(editor.getHTML()).toBe('<p>xyz</p>')
})

/** A text with a line across the page, and that line is selected at the focus. */
function startOnLine() {
    const editor = start('one\n\n---\n\ntwo')
    editor.commands.setNodeSelection(5)
    send('focus', 'keep')
    return editor
}

test('early keys take the place of a selected line, and the next key comes behind them', () => {
    const editor = startOnLine()
    send('typed', 'x')
    press(editor, 'z')
    send('typed', 'y')
    expect(editor.getHTML()).toBe('<p>one</p><p>xyz</p><p>two</p>')
})

test('early keys stay with the key of the page that took the place of a selected line', () => {
    const editor = startOnLine()
    press(editor, 'k')
    send('typed', 'x\ny')
    press(editor, '!')
    expect(editor.getHTML()).toBe('<p>one</p><p>x</p><p>yk!</p><p>two</p>')
})

test('early keys after a Backspace on a selected line do not go into the next text', () => {
    const editor = startOnLine()
    editor.commands.deleteSelection()
    send('typed', 'x')
    send('typed', 'y')
    expect(editor.getHTML()).toBe('<p>one</p><p>xy</p><p>two</p>')
})

/** The first item of a list is selected at the focus, and the rest of the text is below the list. */
function startOnItem() {
    const editor = start('- a\n- b\n\ntail')
    editor.commands.setNodeSelection(1)
    send('focus', 'keep')
    return editor
}

test('early keys come before the key of the page that took the place of a selected list item', () => {
    const editor = startOnItem()
    press(editor, 'k')
    send('typed', 'x')
    expect(editor.getText()).toContain('xk')
})

test('early keys delete no text that the user selected after the focus', () => {
    const editor = startOnItem()
    const end = editor.state.doc.content.size - 1
    editor.commands.setTextSelection({ from: end - 4, to: end })
    send('typed', 'x')
    expect(editor.getText()).toMatch(/tail/)
    expect(editor.getText()).toMatch(/x/)
})

test('early keys after a Backspace on a selected line keep the next line', () => {
    const editor = start('one\n\n---\n\n---\n\ntwo')
    editor.commands.setNodeSelection(5)
    send('focus', 'keep')
    editor.commands.deleteSelection()
    send('typed', 'x')
    expect(editor.getHTML()).toBe('<p>one</p><p>x</p><hr><p>two</p>')
})

test.each([
    ['a line', '---\n\ntwo', '<hr>'],
    ['a table', '| a |\n| --- |\n| b |\n\ntwo', '<table'],
])('early keys before %s come before it, also when the user touched another place', (_, text, next) => {
    const editor = start(text)
    const { state, view } = editor
    view.dispatch(state.tr.setSelection(new GapCursor(state.doc.resolve(0))))
    send('focus', 'keep')
    editor.commands.setTextSelection(state.doc.content.size - 1)
    send('typed', 'x')
    send('typed', 'y\nz')
    press(editor, '!')
    expect(editor.getHTML().startsWith(`<p>xy</p><p>z</p>${next}`)).toBe(true)
    expect(editor.getHTML()).toContain('<p>two!</p>')
})

test.each([
    ['one line', 'y', '<p>one!</p><p>xy</p><p>two</p>'],
    ['two lines', 'y\nz', '<p>one!</p><p>xy</p><p>z</p><p>two</p>'],
])('early keys for a selected line stay there after a touch at another place: %s', (_, rest, html) => {
    const editor = startOnLine()
    editor.commands.setTextSelection(4)
    send('typed', 'x')
    send('typed', rest)
    press(editor, '!')
    expect(editor.getHTML()).toBe(html)
})

test('bold goes on after an Enter', () => {
    const editor = start('**one**')
    send('focus', 'end')
    send('typed', '\ntwo')
    expect(editor.getHTML()).toBe('<p><strong>one</strong></p><p><strong>two</strong></p>')
})

test('the rest of the early keys comes before a key of the page too', () => {
    const editor = start('Note')
    send('focus', 'end')
    send('typed', ' he')
    press(editor, 'o')
    send('typed', 'll')
    expect(editor.getText()).toBe('Note hello')
})

test('a key of the page that took the place of the selected text stays', () => {
    const editor = start('one two')
    editor.commands.setTextSelection({ from: 1, to: 4 })
    send('focus', 'keep')
    press(editor, 'x')
    send('typed', 'si')
    expect(editor.getText()).toBe('six two')
})

test('an edit of another person between the focus and the early keys does not move them', () => {
    const doc = new Y.Doc()
    const block = new Y.XmlElement('paragraph')
    const words = new Y.XmlText('Note')
    block.insert(0, [words])
    doc.getXmlFragment('prosemirror').insert(0, [block])
    const editor = startWith({
        is: 'shared',
        field: 'prosemirror',
        state: encodeUpdate(Y.encodeStateAsUpdate(doc)),
        user: { id: 'u-ann', name: 'Ann', color: '#305500' },
    })
    send('focus', 'end')
    const before = Y.encodeStateVector(doc)
    const other = new Y.XmlElement('paragraph')
    other.insert(0, [new Y.XmlText('Other')])
    doc.getXmlFragment('prosemirror').insert(0, [other])
    const update = encodeUpdate(Y.encodeStateAsUpdate(doc, before))
    page.receive(JSON.stringify(makeMessage('yjs', YJS_UPDATE, { update })))
    expect(editor.getHTML()).toContain('Other')
    send('typed', ' hel')
    press(editor, 'lo')
    expect(editor.getHTML()).toBe('<p>Other</p><p>Note hello</p>')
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
