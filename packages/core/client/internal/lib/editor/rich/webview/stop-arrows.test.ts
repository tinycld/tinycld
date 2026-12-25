// @vitest-environment happy-dom
import type { Editor, JSONContent } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, Selection } from '@tiptap/pm/state'
import { expect, test, vi } from 'vitest'
import { makeEditor } from '../markdown-test-editor'
import { stopLostArrow } from './stop-arrows'

// happy-dom moves no caret and has no lines, so these tests see only which key is stopped at which place

type Key = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'
const KEYS: Key[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

const text = (value: string): JSONContent => ({
    type: 'paragraph',
    content: value ? [{ type: 'text', text: value }] : undefined,
})
const image: JSONContent = {
    type: 'paragraph',
    content: [{ type: 'image', attrs: { src: 'https://a.test/a.png' } }],
}
const cell = (value: string): JSONContent => ({ type: 'tableCell', content: [text(value)] })
const table: JSONContent = {
    type: 'table',
    content: [{ type: 'tableRow', content: [cell('a'), cell('b')] }],
}
const list: JSONContent = {
    type: 'bulletList',
    content: [
        { type: 'listItem', content: [text('ab')] },
        { type: 'listItem', content: [text('cd')] },
    ],
}
const task: JSONContent = {
    type: 'taskList',
    content: [{ type: 'taskItem', attrs: { checked: false }, content: [text('ab')] }],
}

const open = (...content: JSONContent[]) => makeEditor({ type: 'doc', content })

const select = (editor: Editor, selection: Selection) =>
    editor.view.dispatch(editor.state.tr.setSelection(selection))
const toStart = (editor: Editor) => select(editor, Selection.atStart(editor.state.doc))
const toEnd = (editor: Editor) => select(editor, Selection.atEnd(editor.state.doc))

function isStopped(editor: Editor, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init })
    stopLostArrow(editor, event)
    return event.defaultPrevented
}
const stoppedKeys = (editor: Editor) => KEYS.filter(key => isStopped(editor, key))

/** The answer of a browser: the caret is in the first and in the last line of its block, or in none of them. */
const inLine = (editor: Editor, isIn: boolean) =>
    vi.spyOn(editor.view, 'endOfTextblock').mockReturnValue(isIn)

test.each<[string, JSONContent[]]>([
    ['two texts', [text('ab'), text('cd')]],
    ['a list', [list]],
    ['a table first', [table, text('ab')]],
    ['a table last', [text('ab'), table]],
    ['a task box first', [task, text('ab')]],
    ['an image first', [image, text('ab')]],
    ['an image last', [text('ab'), image]],
    ['an empty text first', [text(''), text('ab')]],
    ['an empty text last', [text('ab'), text('')]],
])('%s: the keys that go out at the start and at the end are stopped', (_name, content) => {
    const editor = open(...content)
    inLine(editor, true)
    toStart(editor)
    expect(stoppedKeys(editor)).toEqual(['ArrowLeft', 'ArrowUp'])
    toEnd(editor)
    expect(stoppedKeys(editor)).toEqual(['ArrowRight', 'ArrowDown'])
})

test('an empty text has no place to go', () => {
    const editor = open(text(''))
    inLine(editor, true)
    expect(stoppedKeys(editor)).toEqual(KEYS)
})

test('from right to left, the outward side is the other one', () => {
    const editor = open(text('אב'), text('גד'))
    inLine(editor, true)
    // happy-dom does not give the direction of a parent to a child
    const { style } = document.createElement('p')
    style.direction = 'rtl'
    const styles = vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue(style)
    toStart(editor)
    expect(stoppedKeys(editor)).toEqual(['ArrowRight', 'ArrowUp'])
    toEnd(editor)
    expect(stoppedKeys(editor)).toEqual(['ArrowLeft', 'ArrowDown'])
    styles.mockRestore()
})

test.each<[string, JSONContent]>([
    ['rule', { type: 'horizontalRule' }],
    ['table', table],
])('a gap cursor before a first %s, and behind a last one', (_name, node) => {
    const editor = open(node, text('ab'), node)
    const { doc } = editor.state
    select(editor, new GapCursor(doc.resolve(0)))
    expect(stoppedKeys(editor)).toEqual(['ArrowLeft', 'ArrowUp'])
    select(editor, new GapCursor(doc.resolve(doc.content.size)))
    expect(stoppedKeys(editor)).toEqual(['ArrowRight', 'ArrowDown'])
})

test('a selected first rule, and a selected first image', () => {
    const rule = open({ type: 'horizontalRule' }, text('ab'))
    select(rule, NodeSelection.create(rule.state.doc, 0))
    expect(stoppedKeys(rule)).toEqual(['ArrowLeft', 'ArrowUp'])
    const picture = open(image, text('ab'))
    select(picture, NodeSelection.create(picture.state.doc, 1))
    expect(stoppedKeys(picture)).toEqual(['ArrowLeft', 'ArrowUp'])
})

test('in the first line but not at its start, ArrowUp brings the caret to the start, and ArrowDown is the mirror', () => {
    const editor = open(task, text('cd'))
    inLine(editor, true)
    const { doc } = editor.state
    editor.commands.setTextSelection(4)
    expect(stoppedKeys(editor)).toEqual(['ArrowUp'])
    expect(editor.state.selection.head).toBe(Selection.atStart(doc).head)
    editor.commands.setTextSelection(doc.content.size - 2)
    expect(stoppedKeys(editor)).toEqual(['ArrowDown'])
    expect(editor.state.selection.head).toBe(Selection.atEnd(doc).head)
})

test('the browser moves the caret in all other places', () => {
    const editor = open(text('ab'), text('cd'), text('ef'))
    inLine(editor, false)
    editor.commands.setTextSelection(2)
    expect(stoppedKeys(editor)).toEqual([])
    inLine(editor, true)
    editor.commands.setTextSelection(6)
    expect(stoppedKeys(editor)).toEqual([])
})

test('a modifier, a composition, a selected text, a read-only text and another key stay as they are', () => {
    const editor = open(text('ab'))
    inLine(editor, true)
    toStart(editor)
    for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
        expect(isStopped(editor, 'ArrowLeft', { [modifier]: true })).toBe(false)
    }
    expect(isStopped(editor, 'a')).toBe(false)
    editor.setEditable(false)
    expect(isStopped(editor, 'ArrowLeft')).toBe(false)
    editor.setEditable(true)
    editor.commands.setTextSelection({ from: 1, to: 2 })
    expect(stoppedKeys(editor)).toEqual([])
    editor.commands.selectAll()
    expect(stoppedKeys(editor)).toEqual([])
})
