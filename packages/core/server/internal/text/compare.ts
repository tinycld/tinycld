import { type Block, markupOf } from './blocks'
import { interner, lcsCells, lcsPairs } from './lcs'
import { escapeHtml } from './write'

// Each table is quadratic, and each reader can ask for a compare
/** For one table of blocks by blocks or words by words. */
export const MAX_LCS_CELLS = 4_000_000
// The limit for one table does not bound the number of tables, and a call has one second of JavaScript
const MAX_WORD_CELLS = 3_000_000
/** The word overlap above which a removed and an added block in the same place are one block with word marks. */
const SIMILAR_ENOUGH = 0.5

export type BlockOp =
    | { kind: 'equal'; from: Block; to: Block }
    /** `content` is that of `to`, with the word marks. */
    | { kind: 'changed'; to: Block; content: string }
    | { kind: 'insert'; to: Block }
    | { kind: 'delete'; from: Block }

export function compareBlocks(from: Block[], to: Block[]): BlockOp[] {
    let cellsLeft = MAX_WORD_CELLS

    /** The content with word marks, or null when the two blocks must show as one removed and one added. */
    const wordDiff = (a: Block, b: Block): string | null => {
        if (!a.plain || !b.plain || a.tag !== b.tag) return null
        // A block with no text has nothing to mark
        if (!a.hasText || !b.hasText) return null
        // Before the words of a long block become a list
        if (wordCount(a.key) * wordCount(b.key) > MAX_LCS_CELLS) return null
        const id = interner()
        const wordsA = a.key.split(' ')
        const wordsB = b.key.split(' ')
        const x = Int32Array.from(wordsA, id)
        const y = Int32Array.from(wordsB, id)
        const cells = lcsCells(x, y)
        if (cells > cellsLeft) return null
        cellsLeft -= cells
        const pairs = lcsPairs(x, y)
        if ((2 * pairs.length) / (x.length + y.length) < SIMILAR_ENOUGH) return null
        return markWords(wordsA, wordsB, pairs)
    }

    const gapOps = (deleted: Block[], inserted: Block[]) => {
        const ops: BlockOp[] = []
        let k = 0
        for (; k < deleted.length && k < inserted.length; k += 1) {
            const content = wordDiff(deleted[k], inserted[k])
            if (content === null) break
            ops.push({ kind: 'changed', to: inserted[k], content })
        }
        for (const block of deleted.slice(k)) ops.push({ kind: 'delete', from: block })
        for (const block of inserted.slice(k)) ops.push({ kind: 'insert', to: block })
        return ops
    }

    const id = interner()
    const keys = (blocks: Block[]) => Int32Array.from(blocks, block => id(block.key))
    const pairs = lcsPairs(keys(from), keys(to))
    const ops: BlockOp[] = []
    let i = 0
    let j = 0
    for (const [a, b] of [...pairs, [from.length, to.length] as const]) {
        for (const op of gapOps(from.slice(i, a), to.slice(j, b))) ops.push(op)
        if (a < from.length && b < to.length) ops.push({ kind: 'equal', from: from[a], to: to[b] })
        i = a + 1
        j = b + 1
    }
    return ops
}

function wordCount(key: string): number {
    let count = 1
    for (let at = key.indexOf(' '); at >= 0; at = key.indexOf(' ', at + 1)) count += 1
    return count
}

// The markup inside a changed block is not kept: the block shows as text with marks
function markWords(a: string[], b: string[], pairs: [number, number][]): string {
    const tokens: string[] = []
    const mark = (tag: 'del' | 'ins', words: string[]) => {
        if (words.length > 0) tokens.push(`<${tag}>${escapeHtml(words.join(' '))}</${tag}>`)
    }
    let i = 0
    let j = 0
    for (const [x, y] of [...pairs, [a.length, b.length] as const]) {
        mark('del', a.slice(i, x))
        mark('ins', b.slice(j, y))
        if (x < a.length && y < b.length) tokens.push(escapeHtml(b[y]))
        i = x + 1
        j = y + 1
    }
    return tokens.join(' ')
}

/** A block with the mark of its operation. */
export function writeOp(op: BlockOp): string {
    if (op.kind === 'insert') return withAttr(op.to, 'data-diff="ins"')
    if (op.kind === 'delete') return withAttr(op.from, 'data-diff="del"')
    const { to } = op
    if (op.kind === 'changed') {
        return to.tags ? `${to.tags.head}${to.tags.tail}${op.content}${to.tags.end}` : op.content
    }
    const markup = markupOf(to)
    // A text has no start tag for the mark
    if (!to.tags || markupOf(op.from) === markup) return markup
    return withAttr(to, 'data-changed="format"')
}

function withAttr({ tags, inner }: Block, attr: string): string {
    if (!tags) return `<span ${attr}>${inner}</span>`
    return `${tags.head} ${attr}${tags.tail}${inner}${tags.end}`
}
