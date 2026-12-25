import { collectText, FORMATTING, isInline, oneSpaced } from './nodes'
import { type HtmlElement, type HtmlNode, isElement, isText, parseHtml, release } from './parse'
import { escapeHtml, isDropped, isVoid, isWritten, type Tags, tagsOf, writeContent } from './write'

// A block holds only strings, so the tree of the first text is free before the second one is read

export interface List {
    /** Which list of its document. */
    id: number
    tag: string
    open: string
}

export interface Block {
    /** The tag of an element, or '' for a text. */
    tag: string
    /** Null for a text. */
    tags: Tags | null
    inner: string
    /**
     * What two blocks must have in common to be the same one: the words of the text with one space between them, or the
     * markup of a block with no text. It holds no list of the words: a long block would take much memory.
     */
    key: string
    hasText: boolean
    /** Only text and inline formatting inside, so word marks can replace the content with no loss. */
    plain: boolean
    /** The list around an item. */
    list?: List
    /** A space before this block, between two inline parts. */
    lead: string
}

export interface Fragment {
    /** The one `article` around all blocks. */
    wrapper: Tags | null
    blocks: Block[]
}

export const markupOf = ({ tags, inner }: Block) =>
    tags ? `${tags.head}${tags.tail}${inner}${tags.end}` : inner

// Between the white space of HTML. A no-break space is a part of its word.
const WORD = /[^\t\n\f\r ]+/g

const isBlank = (node: HtmlNode) => isText(node) && /^[\t\n\f\r ]*$/.test(node.value)

export function fragmentOf(source: string): Fragment {
    const tree = parseHtml(source)
    let nodes = tree.filter(isWritten)
    let wrapper: Tags | null = null
    const roots = nodes.filter(node => !isBlank(node))
    const [root] = roots
    if (roots.length === 1 && isElement(root) && root.tagName === 'article') {
        wrapper = tagsOf(root)
        nodes = root.childNodes.filter(isWritten)
    }
    const blocks: Block[] = []
    let lists = 0
    let space: HtmlNode | null = null
    let isAfterInline = false
    for (const node of nodes) {
        if (isBlank(node)) {
            space = node
            continue
        }
        if (isElement(node) && (node.tagName === 'ul' || node.tagName === 'ol')) {
            lists += 1
            const { head, tail } = tagsOf(node)
            const list = { id: lists, tag: node.tagName, open: head + tail }
            for (const item of node.childNodes) {
                if (isWritten(item) && !isBlank(item)) blocks.push({ ...blockOf(item), list })
            }
            isAfterInline = false
        } else {
            const block = blockOf(node)
            if (space && isAfterInline && isInline(node)) block.lead = ' '
            blocks.push(block)
            isAfterInline = isInline(node)
        }
        space = null
    }
    release(tree)
    return { wrapper, blocks }
}

function blockOf(node: HtmlNode): Block {
    if (!isElement(node)) {
        const value = isText(node) ? node.value : ''
        const key = oneSpaced(value, WORD)
        return {
            tag: '',
            tags: null,
            inner: escapeHtml(value),
            key,
            hasText: key !== '',
            plain: false,
            lead: '',
        }
    }
    const text: string[] = []
    collectText([node], isDropped, text)
    const key = oneSpaced(text.join(''), WORD)
    const tags = tagsOf(node)
    const block = {
        tag: node.tagName,
        tags,
        inner: writeContent(node),
        key,
        hasText: key !== '',
        plain: isPlain(node),
        lead: '',
    }
    // No text has a NUL, so no block with a text has the key of a block with none
    if (!block.hasText) block.key = `\0${markupOf(block)}`
    return block
}

// Word marks join the words with one space: a table, or a block that keeps its spaces, would lose its form
const NEVER_PLAIN = new Set(['table', 'pre', 'textarea', 'listing'])

function isPlain(element: HtmlElement): boolean {
    if (NEVER_PLAIN.has(element.tagName) || isVoid(element)) return false
    return element.childNodes.filter(isWritten).every(isPlainInline)
}

function isPlainInline(node: HtmlNode): boolean {
    if (!isElement(node)) return true
    return FORMATTING.has(node.tagName) && node.childNodes.filter(isWritten).every(isPlainInline)
}
