import { Extension } from '@tiptap/core'
import { Fragment, type Node, Slice } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { isInTable } from '@tiptap/pm/tables'

/**
 * A Markdown table has a header row. A pasted table with no header cells, as a spreadsheet gives it, would be saved with
 * an empty one above its data, so its first row becomes the header. Cells that go into a table stay as they are.
 */
export const PastedTableHeader = Extension.create({
    name: 'pastedTableHeader',
    addProseMirrorPlugins() {
        return [
            new Plugin({
                props: {
                    transformPasted: (slice, view) => {
                        if (isInTable(view.state)) return slice
                        const content = withHeaderOfRows(withHeaders(slice.content))
                        return new Slice(content, slice.openStart, slice.openEnd)
                    },
                },
            }),
        ]
    },
})

function withHeaders(fragment: Fragment): Fragment {
    const nodes: Node[] = []
    fragment.forEach(node => {
        // A text node has no content to copy
        const inner = node.isText ? node : node.copy(withHeaders(node.content))
        nodes.push(inner.type.name === 'table' ? withHeaderRow(inner) : inner)
    })
    return Fragment.fromArray(nodes)
}

/** Cells that were copied out of a table of the editor come as rows with no table: the paste makes one around them. */
function withHeaderOfRows(content: Fragment): Fragment {
    const first = content.firstChild
    if (first?.type.spec.tableRole !== 'row') return content
    return content.replaceChild(0, asHeaderRow(first))
}

function withHeaderRow(table: Node): Node {
    const row = table.firstChild
    if (row === null) return table
    return table.copy(table.content.replaceChild(0, asHeaderRow(row)))
}

function asHeaderRow(row: Node): Node {
    const { tableHeader } = row.type.schema.nodes
    const cells: Node[] = []
    row.forEach(cell => {
        cells.push(tableHeader.create(cell.attrs, cell.content, cell.marks))
    })
    return row.copy(Fragment.fromArray(cells))
}
