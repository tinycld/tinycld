import { fragmentOf, markupOf } from '@tinycld/core/server/internal/text/blocks'
import { compareBlocks, MAX_LCS_CELLS, writeOp } from '@tinycld/core/server/internal/text/compare'
import { type Item, writeItems } from '@tinycld/core/server/internal/text/output'
import { checkLength } from '@tinycld/core/server/internal/text/parse'

// No other file of core imports this: only the package that calls it pays the memory of the HTML parser

export {
    type HtmlLimitCode,
    HtmlLimitError,
    MAX_DEPTH,
    MAX_HTML_LENGTH,
    MAX_NODES,
} from '@tinycld/core/server/internal/text/parse'

const TOO_LARGE =
    '<p data-changed="too-large">This document is too large to compare. It is shown without changes marked.</p>'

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
 * `javascript:` link: give it only documents that you would show as they are. It does not make new markup from them: text
 * and attribute values stay escaped. To make this hold in each later read of the output, it drops comments, `script`,
 * `style`, `template`, `noscript`, `iframe`, `xmp`, `noembed`, `noframes`, `plaintext`, `svg` and `math`.
 *
 * It throws `HtmlLimitError` for a text over `MAX_HTML_LENGTH`, `MAX_NODES` or `MAX_DEPTH`.
 */
export function diffHtml(from: string, to: string): string {
    // Both, before the work on the first one
    checkLength(from)
    checkLength(to)
    const before = fragmentOf(from)
    const after = fragmentOf(to)
    const wrapper = after.wrapper ?? before.wrapper

    if (before.blocks.length * after.blocks.length > MAX_LCS_CELLS) {
        const items = after.blocks.map(block => ({
            block,
            markup: markupOf(block),
            isRemoved: false,
        }))
        return TOO_LARGE + writeItems(items, wrapper)
    }

    const items: Item[] = compareBlocks(before.blocks, after.blocks).map(op => ({
        block: op.kind === 'delete' ? op.from : op.to,
        markup: writeOp(op),
        isRemoved: op.kind === 'delete',
    }))
    return writeItems(items, wrapper)
}
