/**
 * The image of core is a block, and Markdown can have one inside a line. A feature can give an image node that is a part
 * of a line (`imageNode` of `buildRichEditorExtensions`), and then each image is in a line.
 */
import type { JSONContent, MarkdownToken } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { isAllowedUri } from '@tiptap/extension-link'
import { Markdown, type MarkdownExtensionOptions } from '@tiptap/markdown'
import * as z from 'zod/mini'
import { attributeOf } from './dom-reads'
import { type ReportMarkdown, readMarkdown, throwLater } from './markdown-fallback'
import { nestMarks } from './markdown-marks'
import { createMarked } from './markdown-parser'
import { readImageText } from './markdown-spelling'
import { hideCodeTabs } from './markdown-tabs'

type Marks = NonNullable<JSONContent['marks']>

/** The library removes the backslashes of an image text only before a bracket, so this reads the source again. */
function imageText(token: MarkdownToken): string {
    const { raw = '', text = '' } = token
    let end = '!['.length
    for (const character of text.split('')) {
        // The source has a backslash that the text does not have.
        end += raw[end] === character ? 1 : 2
    }
    return readImageText(raw.slice('!['.length, end))
}

const MARK_TYPES = ['link', 'bold', 'italic', 'strike', 'underline']

const address = z.string().check(
    z.minLength(1),
    z.refine(value => Boolean(isAllowedUri(value)))
)
const marksSchema = z.array(
    z.union([
        z.object({
            type: z.literal('link'),
            attrs: z.object({ href: address, title: z.nullish(z.string()) }),
        }),
        z.object({ type: z.enum(['bold', 'italic', 'strike', 'underline']) }),
    ])
)

/** The marks in a copied HTML, which can come from another page. */
function readMarks(value: string | null): Marks | null {
    if (!value) return null
    try {
        return marksSchema.safeParse(JSON.parse(value)).data ?? null
    } catch {
        return null
    }
}

export const MarkdownImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            /** The link and the other marks around the image. A block can have no marks of its own. */
            marks: {
                default: null,
                parseHTML: element => readMarks(attributeOf(element, 'data-marks')),
                renderHTML: ({ marks }) => (marks ? { 'data-marks': JSON.stringify(marks) } : {}),
            },
        }
    },
    // The library gives a mark only to a text. So the image has one until `placeImages` reads its marks.
    parseMarkdown: (token, helpers) =>
        helpers.createNode(
            'image',
            { src: token.href, title: token.title, alt: imageText(token) },
            [{ type: 'text', text: '' }]
        ),
})

/** In one order, so that a second load gives the same document. */
function marksAround(image: JSONContent): Marks | null {
    const marks = image.content?.[0].marks
    const rank = (mark: Marks[number]) => MARK_TYPES.indexOf(mark.type)
    return marks?.toSorted((one, other) => rank(one) - rank(other)) ?? null
}

function asBlock({ content: _content, ...image }: JSONContent, marks: Marks | null): JSONContent {
    return marks ? { ...image, attrs: { ...image.attrs, marks } } : image
}

function asPartOfLine({ content: _content, ...image }: JSONContent, marks: Marks | null) {
    return marks ? { ...image, marks } : image
}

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
            blocks.push(asBlock(node, marksAround(node)))
        } else {
            inline.push(node)
        }
    }
    endLine()
    return blocks
}

const isLine = (node: JSONContent) => node.type === 'paragraph' || node.type === 'heading'

/** The schema starts each item with a paragraph, and permits no empty quote. */
function withContent(node: JSONContent, content: JSONContent[]): JSONContent {
    const isItem = node.type === 'listItem' || node.type === 'taskItem'
    const isEmptyQuote = node.type === 'blockquote' && content.length === 0
    const needsParagraph = isEmptyQuote || (isItem && content[0]?.type !== 'paragraph')
    return { ...node, content: needsParagraph ? [{ type: 'paragraph' }, ...content] : content }
}

/** Makes each image a block of its own, in the whole document. */
function separateImages(node: JSONContent): JSONContent {
    if (node.type === 'image') return asBlock(node, marksAround(node))
    if (!node.content) return node
    const content = node.content.flatMap(child =>
        isLine(child) ? splitAtImages(child) : [separateImages(child)]
    )
    return withContent(node, content)
}

/** For an image node that is a part of a line. The library takes an image that is alone in its line out of the line. */
function putImagesInLines(node: JSONContent): JSONContent {
    if (node.type === 'image') return asPartOfLine(node, marksAround(node))
    if (!node.content) return node
    const content = node.content.map(child => {
        const placed = putImagesInLines(child)
        const isAlone = child.type === 'image' && !isLine(node)
        return isAlone ? { type: 'paragraph', content: [placed] } : placed
    })
    return withContent(node, content)
}

interface MarkdownWithImagesOptions extends MarkdownExtensionOptions {
    onError: ReportMarkdown
    /** See `MarkdownReader.maxWork`. */
    maxWork?: number
}

export const MarkdownWithImages = Markdown.extend<MarkdownWithImagesOptions>({
    addOptions() {
        return { ...this.parent?.(), onError: throwLater }
    },
    onBeforeCreate(event) {
        this.options.marked = createMarked()
        const { options } = this.editor
        const { content } = options
        const isMarkdown = options.contentType === 'markdown' && typeof content === 'string'
        // This makes the manager. It would also parse the initial content, without the corrections below.
        if (isMarkdown) options.content = ''
        this.parent?.(event)

        const { manager } = this.storage
        nestMarks(manager)
        const { schema } = this.editor
        const { onError, maxWork } = this.options
        const placeImages = schema.nodes.image?.isInline ? putImagesInLines : separateImages
        const parse = manager.parse.bind(manager)
        const reader = {
            read: (markdown: string) => {
                const { markdown: source, restore } = hideCodeTabs(markdown)
                return restore(placeImages(parse(source)))
            },
            // Each empty line at an end would be a paragraph
            split: (markdown: string) =>
                manager.instance.lexer(markdown).map(({ raw }) => raw.trimEnd()),
            schema,
            onError,
            maxWork,
        }
        manager.parse = markdown => readMarkdown(markdown, reader)
        if (!isMarkdown) return
        const parsed = manager.parse(content)
        // With no content, the editor makes the empty paragraph itself.
        if (parsed.content?.length) options.content = parsed
    },
})
