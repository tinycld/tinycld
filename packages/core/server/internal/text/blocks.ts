import { collectText, FORMATTING, isInline, oneSpaced } from './nodes'
import { type HtmlElement, type HtmlNode, isElement, isText, parseSteps } from './parse'
import type { Steps } from './turns'
import { escapeHtml, isDropped, isVoid, isWritten, type Tags, tagsOf, writeContent } from './write'

// A block holds only strings. Each part of a tree is free as soon as its block is made, so the memory of a call never
// holds a whole tree and all its blocks.

export interface List {
    /** Which list of its document. */
    id: number
    tag: string
    /** The same number for the same start tag, in both texts of a compare. */
    kind: number
    /** The start tag of the list element. */
    own: string
    /** `own` without its `start` and its `>`, for a part of the list that begins at a later item. */
    rest: string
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
    /** The list around an item. All its items share it: a tag for each item would cost items times its size. */
    list?: List
    /** The number of this item in an `ol`, when a part of the list can begin here and not at its first item. */
    start?: number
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

/** `kindOf` gives the `kind` of a list, the same one for both texts of a compare. */
export function* fragmentOf(source: string, kindOf: (tag: string) => number): Steps<Fragment> {
    const { wrapper, nodes } = unwrap(yield* parseSteps(source))
    const share = sharedTags()
    const blocks: Block[] = []
    let lists = 0
    let space: HtmlNode | null = null
    let isAfterInline = false
    // Taken from the list, so that a node is free after its block
    for (let node = nodes.pop(); node; node = nodes.pop()) {
        if (isBlank(node)) {
            space = node
            continue
        }
        if (isElement(node) && (node.tagName === 'ul' || node.tagName === 'ol')) {
            lists += 1
            const own = startTag(node)
            const list = {
                id: lists,
                tag: node.tagName,
                kind: kindOf(own),
                own,
                rest: restOf(node),
            }
            yield* addItems(node, list, share, blocks)
            isAfterInline = false
        } else {
            const block = takeBlock(node, share)
            if (space && isAfterInline && isInline(node)) block.lead = ' '
            blocks.push(block)
            isAfterInline = isInline(node)
        }
        space = null
        yield
    }
    return { wrapper, blocks }
}

/** The nodes inside the one `article`, or all of them, the last one first. It empties `tree`. */
function unwrap(tree: HtmlNode[]): { wrapper: Tags | null; nodes: HtmlNode[] } {
    const nodes = tree.filter(isWritten)
    tree.length = 0
    const roots = nodes.filter(node => !isBlank(node))
    const [root] = roots
    if (roots.length !== 1 || !isElement(root) || root.tagName !== 'article')
        return { wrapper: null, nodes: nodes.reverse() }
    return { wrapper: tagsOf(root), nodes: root.childNodes.filter(isWritten).reverse() }
}

type Share = (tags: Tags) => Tags

/** One object for equal tags: most blocks of a long text have the same ones, and each would have its own strings. */
function sharedTags(): Share {
    const shared = new Map<string, Tags>()
    return tags => {
        const key = tags.head + tags.tail
        const known = shared.get(key)
        if (known) return known
        shared.set(key, tags)
        return tags
    }
}

function startTag(element: HtmlElement): string {
    const { head, tail } = tagsOf(element)
    return head + tail
}

const restOf = (list: HtmlElement) =>
    tagsOf({ ...list, attrs: list.attrs.filter(({ name }) => name !== 'start') }).head

function numberOf(element: HtmlElement, attribute: string): number | undefined {
    const value = element.attrs.find(({ name }) => name === attribute)?.value
    const number = Number.parseInt(value ?? '', 10)
    return Number.isNaN(number) ? undefined : number
}

const isListItem = (node: HtmlNode): node is HtmlElement => isElement(node) && node.tagName === 'li'

/** Adds the blocks of a list, with the number that a browser gives each item of an `ol`. */
function* addItems(element: HtmlElement, list: List, share: Share, blocks: Block[]): Steps<void> {
    const items = element.childNodes.filter(item => isWritten(item) && !isBlank(item))
    element.childNodes = []
    const isOrdered = element.tagName === 'ol'
    const isReversed = element.attrs.some(({ name }) => name === 'reversed')
    const step = isReversed ? -1 : 1
    let next = numberOf(element, 'start') ?? (isReversed ? items.filter(isListItem).length : 1)
    items.reverse()
    let index = 0
    for (let item = items.pop(); item; item = items.pop()) {
        const number = (isListItem(item) ? numberOf(item, 'value') : undefined) ?? next
        if (isListItem(item)) next = number + step
        const block = takeBlock(item, share)
        block.list = list
        // A reversed list without `start` counts from the number of its items, so also its first part needs the number
        block.start = isOrdered && (index > 0 || isReversed) ? number : undefined
        blocks.push(block)
        index += 1
        yield
    }
}

/**
 * The block of a node. After it, the node holds no child and no attribute, also while the parser still refers to it:
 * only its tag is still to read.
 */
function takeBlock(node: HtmlNode, share: Share): Block {
    const block = blockOf(node)
    if (block.tags) block.tags = share(block.tags)
    // Most texts are their own key: one string for both
    if (block.key === block.inner) block.key = block.inner
    if (isElement(node)) {
        node.childNodes = []
        node.attrs = []
    }
    return block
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
