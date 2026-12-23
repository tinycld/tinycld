// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { liveEditor } from '../editor-test-surface'
import type { UseRichEditorOptions } from './options'
import { useRichEditor } from './use-rich-editor'

// A new generation is another surface: it must get nothing of the one before. The same generation is the same surface:
// it must keep each typed character, also when Tiptap needs a new editor for a new option.

afterEach(cleanup)

function Host(options: UseRichEditorOptions) {
    const { EditorComponent } = useRichEditor(options)
    return h(EditorComponent)
}

const TRIGGER = {
    id: 'people',
    char: '@',
    allItems: [{ id: 'u1', label: 'Ada' }],
    insertTemplate: '[[@{id}|{label}]] ',
    insertsMentionNode: true,
    onStateChange: () => {},
}

function editor() {
    const found = liveEditor()
    if (!found) throw new Error('no editor')
    return found
}

test('a new generation has its own text and no undo history', () => {
    const { rerender } = render(h(Host, { initialContent: '<p>alpha</p>', generation: 0 }))
    act(() => {
        editor().commands.insertContent('typed ')
    })
    rerender(h(Host, { initialContent: '<p>beta</p>', generation: 1 }))
    expect(editor().getText()).toBe('beta')
    act(() => {
        editor().commands.undo()
    })
    expect(editor().getText()).toBe('beta')
})

test.each(['onFocus', 'onBlur'] as const)('%s of the old editor goes to the old surface', event => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(h(Host, { generation: 0, [event]: first }))
    const old = editor()
    rerender(h(Host, { generation: 1, [event]: second }))
    old.options[event]({ editor: old } as never)
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
})

test('a new option of the same surface keeps the text, the mentions, the caret and the focus', () => {
    const options = { initialContent: 'Hi [[@u1|Ada]]', contentFormat: 'markdown' as const }
    const { rerender } = render(h(Host, { ...options, triggers: [TRIGGER] }))
    const first = editor()
    act(() => {
        first.view.dom.focus()
        first.commands.insertContentAt(1, 'typed ')
        first.commands.setTextSelection(3)
    })

    rerender(h(Host, { ...options, triggers: [TRIGGER], placeholder: 'Write here' }))
    expect(editor()).not.toBe(first)
    expect(editor().getText()).toBe('typed Hi @Ada')
    expect(JSON.stringify(editor().getJSON())).toContain('tinycldMention')
    expect(editor().state.selection.from).toBe(3)
    expect(document.activeElement).toBe(editor().view.dom)

    // An editor without the mention node has the token
    rerender(h(Host, options))
    expect(editor().getText()).toBe('typed Hi [[@u1|Ada]]')
})
