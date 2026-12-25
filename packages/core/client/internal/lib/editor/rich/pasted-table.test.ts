// @vitest-environment happy-dom
import { expect, test } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import { makeEditor } from './markdown-test-editor'

const row = (...cells: string[]) => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`
/** As a spreadsheet and many web pages give a table: no header cells. */
const PLAIN = `<table><tbody>${row('a', 'b')}${row('1', '2')}</tbody></table>`

/** The rows of the Markdown table, with no spaces and no line of dashes. */
const rowsOf = (markdown: string) =>
    markdown
        .split('\n')
        .filter(line => line.startsWith('|') && !line.includes('---'))
        .map(line => line.replaceAll(' ', ''))

test('the first row of a pasted table with no header cells is its header row', () => {
    const editor = makeEditor('')
    editor.view.pasteHTML(PLAIN)
    expect(rowsOf(getEditorMarkdown(editor))).toEqual(['|a|b|', '|1|2|'])
})

test('a pasted table with a header row keeps it', () => {
    const editor = makeEditor('')
    editor.view.pasteHTML(
        `<table><thead><tr><th>h</th><th>i</th></tr></thead><tbody>${row('1', '2')}</tbody></table>`
    )
    expect(rowsOf(getEditorMarkdown(editor))).toEqual(['|h|i|', '|1|2|'])
})

test('cells that are pasted into a table stay cells', () => {
    const editor = makeEditor('| h | i |\n| --- | --- |\n| 1 | 2 |')
    let inBody = 0
    editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === '1') inBody = pos
    })
    editor.commands.setTextSelection(inBody)
    editor.view.pasteHTML(PLAIN)
    expect(editor.getHTML().match(/<th[ >]/g)).toHaveLength(2)
})
