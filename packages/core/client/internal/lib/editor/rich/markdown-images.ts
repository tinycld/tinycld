/**
 * The image of core is a block, and Markdown can have one inside a line. A feature can give an image node that is a part
 * of a line (`imageNode` of `buildRichEditorExtensions`), and then each image is in a line.
 */
import type { JSONContent } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'

const isCode = (node: JSONContent) => node.marks?.some(mark => mark.type === 'code') ?? false

/** Without the spaces and the line breaks at one edge. The spaces of a code are content. */
function trimEdge(nodes: JSONContent[], edge: 'start' | 'end'): JSONContent[] {
    const isStart = edge === 'start'
    const node = nodes.at(isStart ? 0 : -1)
    if (!node) return nodes
    const others = isStart ? nodes.slice(1) : nodes.slice(0, -1)
    if (node.type === 'hardBreak') return trimEdge(others, edge)
    if (node.type !== 'text' || isCode(node)) return nodes
    const text = isStart ? node.text?.trimStart() : node.text?.trimEnd()
    if (!text) return trimEdge(others, edge)
    return isStart ? [{ ...node, text }, ...others] : [...others, { ...node, text }]
}

/** The library leaves an image in the paragraph or heading that holds it, where the schema permits none. */
function splitAtImages(line: JSONContent): JSONContent[] {
    const content = line.content ?? []
    if (!content.some(node => node.type === 'image')) return [line]

    const blocks: JSONContent[] = []
    let inline: JSONContent[] = []
    function endLine() {
        const trimmed = trimEdge(trimEdge(inline, 'start'), 'end')
        if (trimmed.length > 0) blocks.push({ ...line, content: trimmed })
        inline = []
    }
    for (const node of content) {
        if (node.type === 'image') {
            endLine()
            blocks.push(node)
        } else {
            inline.push(node)
        }
    }
    endLine()
    return blocks
}

const isLine = (node: JSONContent) => node.type === 'paragraph' || node.type === 'heading'

/** Makes each image a block of its own, in the whole document. */
function separateImages(node: JSONContent): JSONContent {
    if (!node.content) return node
    const content = node.content.flatMap(child =>
        isLine(child) ? splitAtImages(child) : [separateImages(child)]
    )
    // The schema starts each item with a paragraph.
    const isItem = node.type === 'listItem' || node.type === 'taskItem'
    const needsParagraph = isItem && content[0]?.type !== 'paragraph'
    return { ...node, content: needsParagraph ? [{ type: 'paragraph' }, ...content] : content }
}

/** For an image node that is a part of a line. The library takes an image that is alone in its line out of the line. */
function putImagesInLines(node: JSONContent): JSONContent {
    if (!node.content || isLine(node)) return node
    const content = node.content.map(child =>
        child.type === 'image' ? { type: 'paragraph', content: [child] } : putImagesInLines(child)
    )
    return { ...node, content }
}

export const MarkdownWithImages = Markdown.extend({
    onBeforeCreate(event) {
        // This makes the manager, and parses the initial content.
        this.parent?.(event)
        const { manager } = this.storage
        const placeImages = this.editor.schema.nodes.image?.isInline
            ? putImagesInLines
            : separateImages
        const parse = manager.parse.bind(manager)
        manager.parse = markdown => placeImages(parse(markdown))

        const { options } = this.editor
        const { content } = options
        if (options.contentType !== 'markdown' || typeof content !== 'object') return
        if (content && !Array.isArray(content)) options.content = placeImages(content)
    },
})
