// @vitest-environment happy-dom
import type { Editor } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import { createDocumentSteps, type StartMemory } from './document-steps'
import { getEditorMarkdown } from './editor-markdown'
import { makeEditor, mentionExtensions } from './markdown-test-editor'

function stepsFor(content: string, extensions?: Parameters<typeof makeEditor>[1]) {
    const editor = makeEditor(content, extensions)
    const memory: StartMemory = { start: null }
    const steps = createDocumentSteps(editor, memory)
    steps.markStart()
    return { editor, steps, memory }
}

const typeAtEnd = (editor: Editor, text: string) => {
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)
}

describe('the start', () => {
    test('has nothing that the user typed after it', () => {
        const { editor, steps } = stepsFor('one')
        typeAtEnd(editor, ' two')
        expect(steps.write('markdown', steps.start())).toBe('one')
        expect(getEditorMarkdown(editor)).toBe('one two')
    })

    test('goes to the next editor, also when that one has no mention node', () => {
        const { steps, memory } = stepsFor('hi [[@u1|Ann]]', mentionExtensions())
        expect(steps.write('markdown', steps.start())).toBe('hi [[@u1|Ann]]')
        const next = createDocumentSteps(makeEditor(''), memory)
        expect(next.start().textContent).toBe('hi [[@u1|Ann]]')
    })
})

describe('replaceStart', () => {
    test('puts the text in the place of the start, with the caret at the end', () => {
        const { editor, steps } = stepsFor('old')
        expect(steps.replaceStart('<p>kept</p>', 'markdown')).toEqual({
            text: 'kept',
            hasTyped: false,
        })
        expect(getEditorMarkdown(editor)).toBe('kept')
        expect(editor.state.selection.from).toBe('kept'.length + 1)
    })

    test.each([
        ['old', 'x', 'keptx'],
        ['', 'x', 'keptx'],
        // The two searches for the difference overlap in a run of the same letter
        ['ab', 'b', 'keptb'],
        ['aa', 'aa', 'keptaa'],
    ])('keeps what the user typed after the start: %j and %j', (start, typed, result) => {
        const { editor, steps } = stepsFor(start)
        typeAtEnd(editor, typed)
        expect(steps.replaceStart('<p>kept</p>', 'markdown')).toEqual({
            text: 'kept',
            hasTyped: true,
        })
        expect(getEditorMarkdown(editor)).toBe(result)
        typeAtEnd(editor, '!')
        expect(getEditorMarkdown(editor)).toBe(`${result}!`)
    })

    test('keeps the marks and the paragraphs that the user typed', () => {
        const { editor, steps } = stepsFor('old')
        typeAtEnd(editor, '<strong>b</strong>')
        editor.commands.insertContentAt(editor.state.doc.content.size, '<p>next</p>')
        steps.replaceStart('<p>kept</p>', 'markdown')
        expect(getEditorMarkdown(editor)).toBe('kept**b**\n\nnext')
    })

    test('a second replace does not take the typed text of the first as the start', () => {
        const { editor, steps } = stepsFor('old')
        typeAtEnd(editor, 'x')
        steps.replaceStart('', 'html')
        expect(editor.getText()).toBe('x')
        steps.replaceStart('<p>a</p>', 'html')
        expect(editor.getText()).toBe('ax')
    })

    test('a text that was removed is no typed text', () => {
        const { editor, steps } = stepsFor('hello')
        editor.commands.deleteRange({ from: 2, to: 4 })
        expect(steps.replaceStart('<p>kept</p>', 'html').hasTyped).toBe(false)
        expect(editor.getText()).toBe('kept')
    })

    test('shows an unreadable text as it is, but not over a text that the user typed', () => {
        const { editor, steps } = stepsFor('')
        typeAtEnd(editor, 'typed')
        const refused = { text: null, hasTyped: true, isRefused: true }
        expect(steps.replaceStart('<p>kept</p>', 'markdown', '\n**kept  \n')).toEqual(refused)
        expect(getEditorMarkdown(editor)).toBe('typed')
        steps.markStart()
        const shown = { text: '\n**kept  \n', hasTyped: false }
        expect(steps.replaceStart('<p>kept</p>', 'markdown', '\n**kept  \n')).toEqual(shown)
        expect(getEditorMarkdown(editor)).toBe('\n**kept  \n')
        expect(editor.isEditable).toBe(false)
    })
})
