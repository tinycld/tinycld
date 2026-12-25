import { diffSteps } from '@tinycld/core/server/internal/text/diff'
import { checkLength, HtmlLimitError } from '@tinycld/core/server/internal/text/parse'
import { inTurns } from '@tinycld/core/server/internal/text/turns'

// No other file of core imports this: only the package that calls it pays the memory of the HTML parser

export {
    type HtmlLimitCode,
    MAX_DEPTH,
    MAX_HTML_LENGTH,
    MAX_NODES,
} from '@tinycld/core/server/internal/text/parse'
export { HtmlLimitError }

/**
 * `to` with the changes from `from` marked, for the compare of two versions of a document. It works on blocks (paragraphs,
 * headings, list items) and, in a changed block, on words. An empty `from` marks each block as added.
 *
 * - `data-diff="ins"` or `data-diff="del"` on a block that was added or removed. It is an attribute, so that lists and
 *   tables stay valid.
 * - `<ins>` and `<del>` around the words that changed in a block.
 * - `data-changed="format"` on a block with the same text and other markup.
 *
 * **It is not a sanitizer.** The elements of the inputs stay with all their attributes, also an event handler and a
 * `javascript:` link: show the result only in `HtmlSurface`, as you show the document. It does not make new markup from
 * them: text and attribute values stay escaped. To make this hold in each later read of the output, it drops comments,
 * `script`, `style`, `template`, `noscript`, `iframe`, `xmp`, `noembed`, `noframes`, `plaintext`, `svg` and `math`.
 *
 * It throws `HtmlLimitError` for a text over `MAX_HTML_LENGTH`, `MAX_NODES` or `MAX_DEPTH`. An output over
 * `MAX_OUTPUT_LENGTH` of `internal/text/output` shows the second text with a note and no marks, as too many blocks do.
 *
 * **Call it in a route, an rpc function or a job, not in a hook that runs in the write, a transaction or a seed: timers do
 * not work there.** A compare of large texts takes longer than one turn of a call, so it ends the turn at short intervals
 * with a timer. A small one ends before that, so a test with a small text does not show the fault.
 *
 * **Wait for one compare before you start the next in the same call:** the memory of two adds up.
 */
export async function diffHtml(from: string, to: string): Promise<string> {
    checkLength(from)
    checkLength(to)
    return inTurns(diffSteps(from, to))
}
