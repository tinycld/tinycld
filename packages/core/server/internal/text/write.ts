import { html } from 'parse5'
import { type HtmlElement, type HtmlNode, isElement, isText } from './parse'

// The text of most of these is not escaped, and `svg` and `math` change how a browser reads what is in them. So a later
// read of the output could make markup of text. A rich text has none of them.
const DROPPED = new Set([
    'script',
    'style',
    'template',
    'noscript',
    'xmp',
    'iframe',
    'noembed',
    'noframes',
    'plaintext',
])

const VOID = new Set([
    ...['area', 'base', 'basefont', 'bgsound', 'br', 'col', 'embed', 'hr', 'img', 'input'],
    ...['keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr'],
])

/** A browser drops one line break at the start of these, so the writer adds one. */
const EATS_LINE_BREAK = new Set(['pre', 'textarea', 'listing'])

export const isDropped = (element: HtmlElement) =>
    element.namespaceURI !== html.NS.HTML || DROPPED.has(element.tagName)

/** False for what the output never has: a comment and a dropped element. */
export const isWritten = (node: HtmlNode) => isText(node) || (isElement(node) && !isDropped(node))

export const isVoid = (element: HtmlElement) => VOID.has(element.tagName)

const ESCAPES = [
    ['&', '&amp;'],
    ["'", '&#39;'],
    ['<', '&lt;'],
    ['>', '&gt;'],
    ['"', '&#34;'],
    ['\r', '&#13;'],
]

/** For a text and for the value of an attribute, as Go escapes them. */
export function escapeHtml(text: string): string {
    let escaped = text
    // One pass for each character, `&` first: a function for each match would take much memory for a long text
    for (const [character, entity] of ESCAPES) escaped = escaped.replaceAll(character, entity)
    return escaped
}

/** A start tag in two parts, so that one more attribute fits between them, and the end tag. */
export interface Tags {
    head: string
    tail: string
    end: string
}

export function tagsOf(element: HtmlElement): Tags {
    let head = `<${element.tagName}`
    for (const { name, value } of element.attrs) {
        // Only the compare sets these attributes. An `ins` or `del` element of the document stays, and looks like a word mark
        if (name === 'data-diff' || name === 'data-changed') continue
        head += ` ${name}="${escapeHtml(value)}"`
    }
    if (isVoid(element)) return { head, tail: '/>', end: '' }
    return { head, tail: '>', end: `</${element.tagName}>` }
}

export function writeContent(element: HtmlElement): string {
    const [first] = element.childNodes
    const isBreakLost =
        EATS_LINE_BREAK.has(element.tagName) &&
        first !== undefined &&
        isText(first) &&
        first.value.startsWith('\n')
    return (isBreakLost ? '\n' : '') + element.childNodes.map(writeNode).join('')
}

export function writeNode(node: HtmlNode): string {
    if (isText(node)) return escapeHtml(node.value)
    if (!isElement(node) || isDropped(node)) return ''
    const { head, tail, end } = tagsOf(node)
    return `${head}${tail}${writeContent(node)}${end}`
}
