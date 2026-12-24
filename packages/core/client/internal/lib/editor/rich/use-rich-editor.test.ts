// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { DropZone } from '@tinycld/core/client/components/DropZone'
import { useLayoutEffect } from 'react'
import { afterEach, expect, test } from 'vitest'
import * as Y from 'yjs'
import { h } from '../../../../../../../tests/element'
import { liveEditor } from '../editor-test-surface'
import type { RichEditorResult } from './handle'
import type { UseRichEditorOptions } from './options'
import { useRichEditor } from './use-rich-editor'

/** What each commit gave to the page, in the order of the commits. */
let commits: RichEditorResult[] = []

afterEach(() => {
    cleanup()
    commits = []
})

function Host(options: UseRichEditorOptions) {
    const result = useRichEditor(options)
    // Before the effect in which Tiptap makes the new editor
    useLayoutEffect(() => {
        commits.push(result)
    })
    return h(result.EditorComponent)
}

const last = () => commits[commits.length - 1]

test('the editor is not ready while it is still the one of the last generation', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>alpha</p>', generation: 0 }))
    const { editor: old } = last()
    commits = []
    rerender(h(Host, { initialContent: '<p>beta</p>', generation: 1 }))
    expect(commits.map(({ isReady }) => isReady)).toContain(false)
    expect(last().isReady).toBe(true)
    for (const { isReady, editor } of commits) expect(isReady).toBe(editor !== old)
    expect(await last().editor.getText()).toBe('beta')
})

// An empty text would be saved over the text of the record
test('a read of an editor that is gone fails', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>alpha</p>', generation: 0 }))
    const { editor } = last()
    const read = editor.getText()
    rerender(h(Host, { generation: 1 }))
    await expect(read).resolves.toBe('alpha')
    await expect(editor.getHTML()).rejects.toThrow()
    await expect(editor.getText()).rejects.toThrow()
    await expect(editor.getMarkdown?.()).rejects.toThrow()
})

test('a read in the call gives the text, until the editor is gone', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>one</p>', generation: 0 }))
    const { editor } = last()
    let changes = 0
    const stop = editor.onChange(() => {
        changes += 1
    })
    act(() => {
        liveEditor()?.commands.insertContentAt(4, ' **')
    })
    expect(changes).toBe(1)
    expect(editor.readNow('markdown')).toEqual({ html: '<p>one **</p>', text: 'one \\*\\*' })
    stop()
    act(() => {
        liveEditor()?.commands.insertContentAt(4, 'x')
    })
    expect(changes).toBe(1)
    rerender(h(Host, { generation: 1 }))
    expect(editor.readNow('markdown')).toBeNull()

    const collab = { document: new Y.Doc(), field: 'note:1' }
    rerender(h(Host, { collab, generation: 2 }))
    expect(last().editor.readNow('html')).toBeNull()
})

test('the caret in a link is enough to change the whole link', async () => {
    render(h(Host, { initialContent: '<p>a <a href="https://one.example">link</a> b</p>' }))
    act(() => {
        liveEditor()?.commands.setTextSelection(5)
        last().commands.setLink('https://two.example')
    })
    expect(await last().editor.getMarkdown?.()).toBe('a [link](https://two.example) b')
})

// The page sets no color of its own, so without one the text is black, also on the dark theme
test('the text has the color of the theme', () => {
    render(h(Host, { initialContent: '<p>one</p>' }))
    const dom = liveEditor()?.view.dom
    if (!dom) throw new Error('no editor')
    document.documentElement.style.setProperty('--color-foreground', 'green')
    expect(getComputedStyle(dom).color).toBe('green')
})

/** Drags over the editor in a zone. The drop is in `drop-zone.spec.ts`, because this page has no layout. */
function dragOverEditor(options: UseRichEditorOptions, types: string[], itemType: string) {
    const zone = { label: 'Drop here', isEnabled: true, onDrop: () => {} }
    const view = render(h(DropZone, zone, h(Host, { initialContent: '<p>one</p>', ...options })))
    const event = new Event('dragover', { bubbles: true, cancelable: true })
    const items = [{ kind: 'file', type: itemType }]
    Object.defineProperty(event, 'dataTransfer', { value: { types, items, dropEffect: 'move' } })
    act(() => {
        liveEditor()?.view.dom.dispatchEvent(event)
    })
    const isZoneShown = view.queryByText('Drop here') !== null
    cleanup()
    return { isZoneShown, isTaken: event.defaultPrevented }
}

test('a drag of files that the editor does not take is for the zone around it', () => {
    const onImageDrop = () => {}
    const forZone = { isZoneShown: true, isTaken: true }
    expect(dragOverEditor({}, ['Files'], 'image/png')).toEqual(forZone)
    expect(dragOverEditor({ onImageDrop }, ['Files'], 'application/pdf')).toEqual(forZone)
    const forEditor = { isZoneShown: false, isTaken: true }
    expect(dragOverEditor({ onImageDrop }, ['Files'], 'image/png')).toEqual(forEditor)
    expect(dragOverEditor({}, ['text/plain'], 'text/plain')).toEqual(forEditor)
})

// The Markdown writer of Tiptap damages this one
test('a read gives a code span with a backtick back', async () => {
    const markdown = 'a `` b`c `` d'
    render(h(Host, { initialContent: markdown, contentFormat: 'markdown' }))
    expect(await last().editor.getMarkdown?.()).toBe(markdown)
})

test.each([
    ['html', '<p>one</p>'],
    ['markdown', 'one'],
] as const)('a shared document has the text, and not the %s of the page', async (contentFormat, initialContent) => {
    const collab = { document: new Y.Doc(), field: 'note:1' }
    render(h(Host, { collab, initialContent, contentFormat }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('true')
    act(() => last().editor.setContent('<p>two</p>'))
    expect(await last().editor.getText()).toBe('')
    // The library corrects a first text itself, but only after it had it for a moment
    expect(liveEditor()?.options.content || null).toBeNull()

    cleanup()
    render(h(Host, { initialContent: '<p>one</p>' }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('false')
})
