// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import type { EditorResult } from '@tinycld/core/client/lib/editor/types'
import { useLayoutEffect } from 'react'
import { afterEach, expect, test } from 'vitest'
import * as Y from 'yjs'
import { h } from '../../../../../../../tests/element'
import { liveEditor } from '../editor-test-surface'
import type { UseRichEditorOptions } from './options'
import { useRichEditor } from './use-rich-editor'

/** What each commit gave to the page, in the order of the commits. */
let commits: EditorResult[] = []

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

test('the caret in a link is enough to change the whole link', async () => {
    render(h(Host, { initialContent: '<p>a <a href="https://one.example">link</a> b</p>' }))
    act(() => {
        liveEditor()?.commands.setTextSelection(5)
        last().commands.setLink('https://two.example')
    })
    expect(await last().editor.getMarkdown?.()).toBe('a [link](https://two.example) b')
})

test('a shared document has the text, and the handle does not write in it', async () => {
    const collab = { document: new Y.Doc(), field: 'note:1' }
    render(h(Host, { collab, initialContent: '<p>one</p>' }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('true')
    act(() => last().editor.setContent('<p>two</p>'))
    expect(await last().editor.getText()).toBe('')

    cleanup()
    render(h(Host, { initialContent: '<p>one</p>' }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('false')
})
