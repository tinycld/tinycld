import { collectText, oneSpaced } from './nodes'
import { type HtmlElement, parseSteps } from './parse'
import type { Steps } from './turns'

// A reader of the page sees none of their text. That of some is markup
const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'noembed', 'noframes'])

const isHidden = (element: HtmlElement) => HIDDEN.has(element.tagName)

/** The work of `plainText`, see there. */
export function* plainSteps(html: string): Steps<string> {
    const nodes = yield* parseSteps(html)
    yield
    const parts: string[] = []
    collectText(nodes, isHidden, parts)
    yield
    return oneSpaced(parts.join(''), /\S+/g)
}
