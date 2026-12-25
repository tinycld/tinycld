import { type Block, type Fragment, fragmentOf, markupOf } from './blocks'
import { compareBlocks, writeOp } from './compare'
import { interner } from './lcs'
import { type Item, MAX_OUTPUT_LENGTH, writeItems } from './output'
import { checkLength, HtmlLimitError } from './parse'
import type { Steps } from './turns'

const TOO_LARGE =
    '<p data-changed="too-large">This document is too large to compare. It is shown without changes marked.</p>'

/** The work of `diffHtml`, see there. */
export function* diffSteps(from: string, to: string): Steps<string> {
    // Both, before the work on the first one
    checkLength(from)
    checkLength(to)
    const kindOf = interner()
    const before = yield* fragmentOf(from, kindOf)
    const after = yield* fragmentOf(to, kindOf)
    const wrapper = after.wrapper ?? before.wrapper

    const marked = yield* markedOutput(before.blocks, after.blocks, wrapper)
    if (marked !== null) return marked

    const items = after.blocks.map(block => ({ block, markup: markupOf(block), isRemoved: false }))
    // The output escapes text and attribute values, so it can be longer than `to`, and also over the limit
    const plain = writeItems(items, wrapper)
    if (plain === null) throw new HtmlLimitError('html_too_large', MAX_OUTPUT_LENGTH)
    return TOO_LARGE + plain
}

/** Null when the blocks are too many to compare, or the result would be too long. */
function* markedOutput(
    from: Block[],
    to: Block[],
    wrapper: Fragment['wrapper']
): Steps<string | null> {
    const ops = yield* compareBlocks(from, to)
    if (!ops) return null
    const items: Item[] = []
    for (const op of ops) {
        const block = op.kind === 'delete' ? op.from : op.to
        items.push({ block, markup: writeOp(op), isRemoved: op.kind === 'delete' })
        yield
    }
    return writeItems(items, wrapper)
}
