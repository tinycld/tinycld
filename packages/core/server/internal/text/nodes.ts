import { type HtmlElement, type HtmlNode, isElement, isText } from './parse'

/** The elements that style text and hold no content of their own. A block with word marks can lose them. */
export const FORMATTING = new Set([
    'span',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'strike',
    'sub',
    'sup',
    'code',
    'mark',
    'small',
])

// The elements that do not end a word
const INLINE = new Set([
    ...FORMATTING,
    ...['a', 'abbr', 'bdi', 'bdo', 'big', 'cite', 'data', 'del', 'dfn', 'font', 'ins', 'kbd'],
    ...['label', 'nobr', 'q', 'samp', 'time', 'tt', 'var', 'wbr'],
])

/**
 * The words that `word` finds in a text, with one space between them. Not `replace` with a pattern: it keeps a result for
 * each match until the end, and a long text then takes all the memory of a call.
 */
export function oneSpaced(text: string, word: RegExp): string {
    let spaced = ''
    for (const [found] of text.matchAll(word)) spaced += spaced === '' ? found : ` ${found}`
    return spaced
}

export const isInline = (node: HtmlNode) =>
    isText(node) || (isElement(node) && INLINE.has(node.tagName))

/** Adds the text of `nodes` to `parts`, with a space around each element that ends a word. `skips` leaves one out. */
export function collectText(
    nodes: HtmlNode[],
    skips: (element: HtmlElement) => boolean,
    parts: string[]
): void {
    for (const node of nodes) {
        if (isText(node)) parts.push(node.value)
        if (!isElement(node) || skips(node)) continue
        const space = INLINE.has(node.tagName) ? '' : ' '
        parts.push(space)
        collectText(node.childNodes, skips, parts)
        parts.push(space)
    }
}
