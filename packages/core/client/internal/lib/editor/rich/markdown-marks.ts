/** The marks of a text (bold, link, …) where the library writes them in a form that a reader does not find. */
import type { JSONContent } from '@tiptap/core'
import type { MarkdownManager } from '@tiptap/markdown'

type Mark = NonNullable<JSONContent['marks']>[number]

const isSame = (one: Mark, other: Mark) =>
    one.type === other.type && JSON.stringify(one.attrs) === JSON.stringify(other.attrs)

/** Each mark gets the index of the last node of its run, for `nestMarks`. */
export function withMarkEnds(nodes: JSONContent[]): JSONContent[] {
    let next: Mark[] = []
    const ended = nodes.toReversed().map((node, index) => {
        const last = nodes.length - 1 - index
        const marks = node.marks?.map(mark => ({
            ...mark,
            end: next.find(other => isSame(mark, other))?.end ?? last,
        }))
        next = marks ?? []
        return marks ? { ...node, marks } : node
    })
    return ended.toReversed()
}

/**
 * Of the marks that start at one text, the library looks only at the next text to find which one ends first. With a link
 * of two texts in a longer bold text, it writes `[**a *b*](/x) c**`. The mark that ends first must be the inner one.
 */
export function nestMarks(manager: MarkdownManager) {
    const name = 'getMarksToOpenForSerialization'
    const findOpening: (...args: unknown[]) => { mark: Mark }[] = Reflect.get(manager, name)
    Reflect.set(manager, name, (...args: unknown[]) =>
        findOpening
            .apply(manager, args)
            .toSorted((one, other) => (one.mark.end ?? 0) - (other.mark.end ?? 0))
    )
}

/** The characters of the private use area stand for a spelling, and each of these starts and ends with a punctuation. */
const PUNCTUATION = /[\p{P}\p{S}\uE000-\uF8FF]/u
/** Some readers take a character of two code units, such as an emoji, as a letter, and some as a punctuation. */
const isLetter = (character: string) =>
    character.length > 1 || (/\S/.test(character) && !PUNCTUATION.test(character))
const isPunctuation = (character: string) => PUNCTUATION.test(character)

/**
 * An emoji can have more than one character, and no mark can start or end between two of them. The sign of a currency is
 * a part of its number.
 */
const EDGE = '(?:(?!\\p{Extended_Pictographic}|\\p{Emoji_Modifier}|\\p{RI}|\\p{Sc})[\\p{P}\\p{S}])+'
const EDGES = { start: new RegExp(`^${EDGE}`, 'u'), end: new RegExp(`${EDGE}$`, 'u') }
const LONGEST_EDGE = 100
/** The marks that a reader finds or not by the characters beside them. */
const FLANKED = ['bold', 'italic', 'strike']
const PLAIN = [...FLANKED, 'underline']

const isPlainText = ({ type, text, marks = [] }: JSONContent) =>
    type === 'text' && Boolean(text) && marks.every(mark => PLAIN.includes(mark.type))

/** Cuts the punctuation at one edge of a text, when a mark ends there and a letter comes directly after it. */
function cutEdge(node: JSONContent, beside: JSONContent | undefined, edge: 'start' | 'end') {
    if (!beside || !isPlainText(node) || !isPlainText(beside)) return [node]
    const { text = '', marks = [] } = node
    const isOf = (other: JSONContent, { type }: Mark) =>
        other.marks?.some(mark => mark.type === type) ?? false
    const kept = marks.filter(mark => !FLANKED.includes(mark.type) || isOf(beside, mark))
    const isBorder = kept.length < marks.length && (beside.marks ?? []).every(m => isOf(node, m))
    const letter = Array.from(beside.text ?? '').at(edge === 'end' ? 0 : -1) ?? ''
    // Only a part: the time of the search grows with the square of the length
    const part = edge === 'end' ? text.slice(-LONGEST_EDGE) : text.slice(0, LONGEST_EDGE)
    const cut = isBorder && isLetter(letter) ? (EDGES[edge].exec(part)?.[0].length ?? 0) : 0
    if (cut === 0 || text.trim().length <= cut) return [node]

    const at = edge === 'end' ? text.length - cut : cut
    const [first, last] = [text.slice(0, at), text.slice(at)]
    return edge === 'end'
        ? [
              { ...node, text: first },
              { ...node, text: last, marks: kept },
          ]
        : [
              { ...node, text: first, marks: kept },
              { ...node, text: last },
          ]
}

/**
 * `**Note:**text` is not bold for a reader: see `separateMarks`. `**Note**:text` is, and a search finds each word in it.
 * So a punctuation at the end or at the start of a mark goes out of the mark, where a letter is beside it.
 */
export function movePunctuation(nodes: JSONContent[]): JSONContent[] {
    const ended = nodes.flatMap((node, index) => cutEdge(node, nodes[index + 1], 'end'))
    return ended.flatMap((node, index) => cutEdge(node, ended[index - 1], 'start'))
}

const referenceOf = (character: string) => `&#${character.codePointAt(0)};`

/** An escaped character, or a run of marks. */
const RUN = /\\[\s\S]|\*+|~~/g

const marksOf = (run: string) => (run === '~~' || run.length < 3 ? [run] : ['**', '*'])

/**
 * A reader takes `**` as the end of a bold text only if the characters on its two sides permit it: `**Note:**text` is not
 * bold, because a punctuation is before the mark and a letter after it. The reference of the letter (`&#116;`) starts and
 * ends with a punctuation, so with it the mark is correct, and the text is the same. A search in the Markdown does not
 * find the word, so this is only for what `movePunctuation` cannot correct, such as a bold link.
 *
 * It reads the Markdown of the library before the placeholders are gone. The code and the addresses are placeholders.
 */
export function separateMarks(markdown: string): string {
    const open = new Set<string>()
    const letters = new Map<number, string>()
    for (const { 0: run, index } of markdown.matchAll(RUN)) {
        if (run.startsWith('\\')) continue
        const end = index + run.length
        const before = Array.from(markdown.slice(Math.max(0, index - 2), index)).at(-1) ?? ''
        const after = String.fromCodePoint(markdown.codePointAt(end) ?? 0x20)
        // The marker of a list
        if (!/\S/.test(before) && !/\S/.test(after)) continue

        for (const mark of marksOf(run)) {
            const isEnd = open.delete(mark)
            if (!isEnd) open.add(mark)
            if (isEnd && isPunctuation(before) && isLetter(after)) letters.set(end, after)
            if (!isEnd && isLetter(before) && isPunctuation(after)) {
                letters.set(index - before.length, before)
            }
        }
    }

    let written = ''
    let done = 0
    for (const [index, letter] of [...letters].sort(([one], [other]) => one - other)) {
        written += markdown.slice(done, index) + referenceOf(letter)
        done = index + letter.length
    }
    return written + markdown.slice(done)
}
