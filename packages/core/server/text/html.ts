import { collectText, oneSpaced } from '@tinycld/core/server/internal/text/nodes'
import { type HtmlElement, parseHtml, release } from '@tinycld/core/server/internal/text/parse'

// No other file of core imports this: only the package that calls it pays the memory of the HTML parser

export {
    type HtmlLimitCode,
    HtmlLimitError,
    MAX_DEPTH,
    MAX_HTML_LENGTH,
    MAX_NODES,
} from '@tinycld/core/server/internal/text/parse'

// A reader of the page sees none of their text. That of some is markup
const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'noembed', 'noframes'])

const isHidden = (element: HtmlElement) => HIDDEN.has(element.tagName)

/**
 * The text of an HTML fragment, for a search index or an excerpt: its entities are decoded, and each run of white space is
 * one space. It is not HTML: escape it where you put it into HTML.
 *
 * It throws `HtmlLimitError` for a text over `MAX_HTML_LENGTH`, `MAX_NODES` or `MAX_DEPTH`.
 */
export function plainText(html: string): string {
    const parts: string[] = []
    const tree = parseHtml(html)
    collectText(tree, isHidden, parts)
    release(tree)
    return oneSpaced(parts.join(''), /\S+/g)
}
