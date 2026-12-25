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
                    transformPasted: (slice, view) =>
                        isInTable(view.state)
                            ? slice
                            : new Slice(withHeaders(slice.content), slice.openStart, slice.openEnd),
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

function withHeaderRow(table: Node): Node {
    const row = table.firstChild
    if (row === null) return table
    const { tableHeader } = table.type.schema.nodes
    const cells: Node[] = []
    row.forEach(cell => {
        cells.push(tableHeader.create(cell.attrs, cell.content, cell.marks))
    })
    return table.copy(table.content.replaceChild(0, row.copy(Fragment.fromArray(cells))))
}
