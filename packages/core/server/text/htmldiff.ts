import {
    type Block,
    type Fragment,
    fragmentOf,
    markupOf,
} from '@tinycld/core/server/internal/text/blocks'
import { compareBlocks, writeOp } from '@tinycld/core/server/internal/text/compare'
import { interner } from '@tinycld/core/server/internal/text/lcs'
import { type Item, MAX_OUTPUT_LENGTH, writeItems } from '@tinycld/core/server/internal/text/output'
import { checkLength, HtmlLimitError } from '@tinycld/core/server/internal/text/parse'

// No other file of core imports this: only the package that calls it pays the memory of the HTML parser

export {
    type HtmlLimitCode,
    MAX_DEPTH,
    MAX_HTML_LENGTH,
    MAX_NODES,
} from '@tinycld/core/server/internal/text/parse'
export { HtmlLimitError }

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
 * `javascript:` link: show the result only in `HtmlSurface`, as you show the document. It does not make new markup from
 * them: text and attribute values stay escaped. To make this hold in each later read of the output, it drops comments,
 * `script`, `style`, `template`, `noscript`, `iframe`, `xmp`, `noembed`, `noframes`, `plaintext`, `svg` and `math`.
 *
 * It throws `HtmlLimitError` for a text over `MAX_HTML_LENGTH`, `MAX_NODES` or `MAX_DEPTH`. An output over
 * `MAX_OUTPUT_LENGTH` of `internal/text/output` shows the second text with a note and no marks, as too many blocks do.
 */
export function diffHtml(from: string, to: string): string {
    // Both, before the work on the first one
    checkLength(from)
    checkLength(to)
    const kindOf = interner()
    const before = fragmentOf(from, kindOf)
    const after = fragmentOf(to, kindOf)
    const wrapper = after.wrapper ?? before.wrapper

    const marked = markedOutput(before.blocks, after.blocks, wrapper)
    if (marked !== null) return marked

    const items = after.blocks.map(block => ({ block, markup: markupOf(block), isRemoved: false }))
    // The output escapes text and attribute values, so it can be longer than `to`, and also over the limit
    const plain = writeItems(items, wrapper)
    if (plain === null) throw new HtmlLimitError('html_too_large', MAX_OUTPUT_LENGTH)
    return TOO_LARGE + plain
}

/** Null when the blocks are too many to compare, or the result would be too long. */
function markedOutput(from: Block[], to: Block[], wrapper: Fragment['wrapper']): string | null {
    const ops = compareBlocks(from, to)
    if (!ops) return null
    const items: Item[] = ops.map(op => ({
        block: op.kind === 'delete' ? op.from : op.to,
        markup: writeOp(op),
        isRemoved: op.kind === 'delete',
    }))
    return writeItems(items, wrapper)
}
