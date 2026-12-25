import { type DefaultTreeAdapterTypes, defaultTreeAdapter, html, parseFragment } from 'parse5'

export type HtmlNode = DefaultTreeAdapterTypes.ChildNode
export type HtmlElement = DefaultTreeAdapterTypes.Element

// The limits fit the memory of a call, and the second of JavaScript that it has, with two such texts and their compare:
// `text-runtime.test.ts` holds that.
/** In UTF-16 code units, the `length` of a string. Also the limit of the attributes of all elements together. */
export const MAX_HTML_LENGTH = 96 * 1024
/** Elements and comments, with those that the parser adds itself. The text nodes need no limit of their own. */
export const MAX_NODES = 3000
/** It bounds the recursion over a tree: the stack of the server ends below 500 levels. */
export const MAX_DEPTH = 100

export type HtmlLimitCode = 'html_too_large' | 'html_too_many_nodes' | 'html_too_deep'

export class HtmlLimitError extends Error {
    readonly code: HtmlLimitCode

    constructor(code: HtmlLimitCode, limit: number) {
        super(`${code}: the limit is ${limit}`)
        this.name = 'HtmlLimitError'
        this.code = code
    }
}

export function checkLength(source: string): void {
    if (source.length > MAX_HTML_LENGTH) throw new HtmlLimitError('html_too_large', MAX_HTML_LENGTH)
}

export const isElement = (node: HtmlNode): node is HtmlElement => 'tagName' in node

export const isText = (node: HtmlNode): node is DefaultTreeAdapterTypes.TextNode =>
    node.nodeName === '#text'

/** The nodes of a fragment, as a browser reads it in a `body`. It throws `HtmlLimitError`. */
export function parseHtml(source: string): HtmlNode[] {
    checkLength(source)
    // The parser first makes two elements of its own, which are not in the result
    let nodes = -2
    // At the node, not at the end: a small text can make the parser add millions of elements
    const count = () => {
        nodes += 1
        if (nodes > MAX_NODES) throw new HtmlLimitError('html_too_many_nodes', MAX_NODES)
    }
    // The parser makes a formatting element again with all its attributes, in each block where it is still open. So the
    // attributes of all elements together can be many times the text, and all later work is as large as they are.
    let attributes = 0
    // Elements that are open. A deep text stops here, before its tree takes the memory of the call. The parser also has
    // open elements of its own, so `checkDepth` has the exact limit.
    let open = 0
    const treeAdapter: typeof defaultTreeAdapter = {
        ...defaultTreeAdapter,
        onItemPush() {
            open += 1
            if (open > MAX_DEPTH + 2) throw new HtmlLimitError('html_too_deep', MAX_DEPTH)
        },
        onItemPop() {
            open -= 1
        },
        createElement(tagName, namespaceURI, attrs) {
            count()
            for (const { name, value } of attrs) attributes += name.length + value.length
            if (attributes > MAX_HTML_LENGTH)
                throw new HtmlLimitError('html_too_large', MAX_HTML_LENGTH)
            return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs)
        },
        createCommentNode(data) {
            count()
            return defaultTreeAdapter.createCommentNode(data)
        },
    }
    const body = defaultTreeAdapter.createElement('body', html.NS.HTML, [])
    const { childNodes } = parseFragment(body, source, { treeAdapter })
    checkDepth(childNodes)
    release(childNodes)
    return childNodes
}

/**
 * Lets the engine free each node when its last user ends. A node and its parent hold each other, and the engine does not
 * always look for such a circle before a call has no memory left. The nodes have no parent after this.
 */
function release(roots: HtmlNode[]): void {
    const open = [...roots]
    for (let node = open.pop(); node; node = open.pop()) {
        node.parentNode = null
        if (isElement(node)) for (const child of node.childNodes) open.push(child)
    }
}

function checkDepth(roots: HtmlNode[]): void {
    const open = roots.map(node => ({ node, depth: 1 }))
    for (let next = open.pop(); next; next = open.pop()) {
        const { node, depth } = next
        if (!isElement(node)) continue
        if (depth > MAX_DEPTH) throw new HtmlLimitError('html_too_deep', MAX_DEPTH)
        for (const child of node.childNodes) open.push({ node: child, depth: depth + 1 })
    }
}
