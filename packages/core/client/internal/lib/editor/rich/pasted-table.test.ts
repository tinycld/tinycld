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

const TABLE = '| h | i |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'

/** The clipboard of the editor after a selection of the cells from the one with `from` to the one with `to`. */
function copiedCells(from: string, to: string): string {
    const editor = makeEditor(TABLE)
    const cells = new Map<string, number>()
    editor.state.doc.descendants((node, pos) => {
        if (node.type.spec.tableRole === 'cell' || node.type.spec.tableRole === 'header_cell') {
            cells.set(node.textContent, pos)
        }
    })
    const anchorCell = cells.get(from) ?? 0
    editor.commands.setCellSelection({ anchorCell, headCell: cells.get(to) ?? 0 })
    return editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML
}

test.each([
    { name: 'body rows', from: '1', to: '4', rows: ['|1|2|', '|3|4|'] },
    { name: 'one body row', from: '3', to: '4', rows: ['|3|4|'] },
    { name: 'a whole table', from: 'h', to: '4', rows: ['|h|i|', '|1|2|', '|3|4|'] },
])('copied $name of a table get one header row outside it', ({ from, to, rows }) => {
    const editor = makeEditor('')
    editor.view.pasteHTML(copiedCells(from, to))
    expect(rowsOf(getEditorMarkdown(editor))).toEqual(rows)
})

test('copied text with a table keeps its header row', () => {
    const source = makeEditor(`Above\n\n${TABLE}\n\nBelow`)
    source.commands.selectAll()
    const copied = source.view.serializeForClipboard(source.state.selection.content())
    const editor = makeEditor('')
    editor.view.pasteHTML(copied.dom.innerHTML)
    expect(rowsOf(getEditorMarkdown(editor))).toEqual(['|h|i|', '|1|2|', '|3|4|'])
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
