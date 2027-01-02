/**
 * The lists of the editor, as CommonMark has them. The library has a reader of its own for ordered lists and for tasks:
 * it ends an item at each line that looks like a list, also in a code block, and it writes two spaces before the content
 * of `1.`, where three are necessary. So `marked` finds each list (`markdown-parser.ts`), and this file reads and writes
 * the items.
 */
import type { JSONContent, MarkdownRendererHelpers, MarkdownToken } from '@tiptap/core'
import { BulletList, ListItem, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list'
import { attributeOf } from './dom-reads'

/** In place of a tokenizer of the library: an extension cannot remove the one of its parent. */
const noTokenizer = { name: 'none', start: () => -1, tokenize: () => undefined }

type Item = MarkdownToken & { checked?: boolean; isTask: boolean }

const isLine = (token?: MarkdownToken) => token?.type === 'text' || token?.type === 'paragraph'
const isBox = (token: MarkdownToken) => token.type === 'checkbox'
const EMPTY_TASK = /^\[([ xX])\]$/

/** Takes the box out of the content. `marked` knows no task with no text. */
function readItem(item: MarkdownToken, isOrdered: boolean): Item {
    const [first, ...others] = item.tokens ?? []
    const isEmptyTask = !isOrdered && isLine(first) && EMPTY_TASK.test(first?.text?.trim() ?? '')
    if (isEmptyTask) {
        const checked = !first?.text?.startsWith('[ ]')
        return { ...item, isTask: true, checked, tokens: others }
    }
    if (!item.task) return { ...item, isTask: false }

    const tokens = (item.tokens ?? [])
        .filter(token => !isBox(token))
        .map((token, index) =>
            index === 0 && isLine(token)
                ? { ...token, tokens: token.tokens?.filter(part => !isBox(part)) }
                : token
        )
    if (!isOrdered) return { ...item, isTask: true, tokens }
    // The editor has no numbered tasks, so the box is a text.
    const box = item.checked ? '[x] ' : '[ ] '
    const [line, ...blocks] = tokens
    const text = { type: 'text', raw: box, text: box }
    const withBox = { ...line, tokens: [text, ...(line?.tokens ?? [])] }
    return { ...item, isTask: false, tokens: [withBox, ...blocks] }
}

/** `marked` gives a line of an item in a list with no empty lines as a text, and leaves the spaces before it. */
function asParagraph(token: MarkdownToken): MarkdownToken {
    if (token.type !== 'text') return token
    const [first, ...others] = token.tokens ?? [token]
    const isPlain = first?.type === 'text'
    const text = first?.text?.trimStart()
    const tokens = isPlain ? [...(text ? [{ ...first, text }] : []), ...others] : token.tokens
    return { ...token, type: 'paragraph', tokens }
}

export const MarkdownBulletList = BulletList.extend({
    /** Reads each kind of list. A list with some tasks becomes one list for each kind. */
    parseMarkdown: (token, helpers) => {
        const parseBlocks = helpers.parseBlockChildren ?? helpers.parseChildren
        const isOrdered = token.ordered === true
        const ownItems: MarkdownToken[] = token.ownItems ?? []
        const lists: JSONContent[] = []
        for (const own of ownItems) {
            const { isTask, checked, tokens = [] } = readItem(own, isOrdered)
            const content = parseBlocks(tokens.map(asParagraph))
            const item = isTask
                ? { type: 'taskItem', attrs: { checked: checked === true }, content }
                : { type: 'listItem', content }
            const plainType = isOrdered ? 'orderedList' : 'bulletList'
            const type = isTask ? 'taskList' : plainType
            const last = lists.at(-1)
            if (last?.type === type) last.content?.push(item)
            else lists.push({ type, content: [item] })
        }
        if (isOrdered && token.start !== 1) lists[0].attrs = { start: token.start }
        return lists
    },
})

export const MarkdownOrderedList = OrderedList.extend({
    markdownTokenizer: noTokenizer,
    parseMarkdown: () => [],
    /** No letters and no roman numerals: Markdown has only numbers, and another reader shows `a. x` as a text. */
    addAttributes() {
        const readStart = (element: HTMLElement) => {
            const start = Number.parseInt(attributeOf(element, 'start') ?? '', 10)
            return Number.isNaN(start) ? 1 : start
        }
        return { start: { default: 1, parseHTML: readStart } }
    },
})

export const MarkdownTaskList = TaskList.extend({ markdownTokenizer: noTokenizer })

/** On the line of the marker, these need no paragraph before them. */
const ON_FIRST_LINE = ['heading', 'codeBlock', 'blockquote', 'table']
/** With no empty line before it, each of these joins the text before it, or changes it. */
const NEEDS_EMPTY_LINE = ['paragraph', 'image', 'horizontalRule', 'table']
const LISTS = ['bulletList', 'orderedList', 'taskList']
/** An empty item or another number cannot end a line of text. */
const ENDS_A_TEXT = /^(?:[-*]|1[.)]) +\S/

function isApart(before: JSONContent, block: JSONContent, written: string): boolean {
    const type = block.type ?? ''
    if (NEEDS_EMPTY_LINE.includes(type)) return true
    if (before.type === 'table' || before.type === type) return true
    return LISTS.includes(type) && !ENDS_A_TEXT.test(written)
}

/** `box` is the one of a task. */
function writeItem(
    node: JSONContent,
    h: MarkdownRendererHelpers,
    marker: string,
    box = ''
): string {
    const [first = { type: 'paragraph' }, ...blocks] = node.content ?? []
    const write = (child: JSONContent, index: number) =>
        h.renderChild?.(child, index) ?? h.renderChildren([child])
    let written = [box, write(first, 0)].filter(Boolean).join(' ')
    blocks.forEach((block, index) => {
        const next = write(block, index + 1)
        if (written === '') {
            written = ON_FIRST_LINE.includes(block.type ?? '') ? next : `\n${next}`
            return
        }
        const before = index === 0 ? first : blocks[index - 1]
        // The box of an empty task is a text for another reader.
        const isAfterBox = index === 0 && written === box
        const separator = isAfterBox || isApart(before, block, next) ? '\n\n' : '\n'
        written += separator + next
    })
    const indent = ' '.repeat(marker.length + 1)
    const lines = written.replace(/\n(?=[^\n])/g, `\n${indent}`)
    return lines === '' || lines.startsWith('\n') ? marker + lines : `${marker} ${lines}`
}

/** `isAlternate`: this list comes directly after one of the same kind. With the same marker, they are one list. */
const bulletOf = (list: JSONContent['attrs']) => (list?.isAlternate ? '*' : '-')

export const MarkdownListItem = ListItem.extend({
    renderMarkdown: (node, h, { parentType, index, meta }) => {
        const list = meta?.parentAttrs
        const number = Math.max(0, list?.start ?? 1) + index
        const numbered = `${number}${list?.isAlternate ? ')' : '.'}`
        return writeItem(node, h, parentType === 'orderedList' ? numbered : bulletOf(list))
    },
})

export const MarkdownTaskItem = TaskItem.extend({
    renderMarkdown: (node, h, { meta }) =>
        writeItem(node, h, bulletOf(meta?.parentAttrs), node.attrs?.checked ? '[x]' : '[ ]'),
})
