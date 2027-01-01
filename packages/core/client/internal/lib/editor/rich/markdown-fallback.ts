/** What the editor shows for a Markdown that it cannot read. No text goes away. */
import { createMeter, isStopped } from '@tinycld/core/client/internal/lib/markdown/parse-meter'
import type { JSONContent } from '@tiptap/core'
import type { Node, Schema } from '@tiptap/pm/model'
import { library } from './markdown-parser'
import { UNREADABLE } from './unreadable-json'

/**
 * A Markdown just below this takes up to 6 s to show on a fast computer, measured in Chromium. The read view has smaller
 * limits, but here a text that is refused cannot be edited, so a long normal text must never come to them.
 */
const MAX_WORK = 3_000_000_000
/**
 * The limit of the editor page on native. A phone is about three times slower than that computer (an estimate), and the
 * app gives up on a page that does not answer (`READING_LIMIT_MS` of `rich-page-host.ts`).
 */
export const NATIVE_MAX_WORK = MAX_WORK / 3
const CELL = 100
/** The library makes a new schema for each tag. */
const TAG = 300_000
/** The parser, the page and the writer call themselves for each level. */
const MAX_DEPTH = 100

/** The error and the values have no text of the user. */
export type ReportMarkdown = (error: Error, extra: MarkdownProblem) => void

export type MarkdownProblem = {
    /** `cost`, `depth` and `parser`: nobody can edit the text. `content`: a block shows as plain text. */
    problem: 'cost' | 'depth' | 'parser' | 'content'
    length: number
}

/** For an editor with no log. The window gets the error. */
export const throwLater: ReportMarkdown = ({ message }, extra) =>
    queueMicrotask(() => {
        throw new Error(message, { cause: extra })
    })

export interface MarkdownReader {
    read: (markdown: string) => JSONContent
    /** The Markdown of each block. */
    split: (markdown: string) => string[]
    schema: Schema
    onError: ReportMarkdown
    /** A text that costs more is not read. The default is the limit of the web. */
    maxWork?: number
}

/** The library has a version of `marked` of its own. Its types are other ones, but what the meter uses is the same. */
const { Lexer, Tokenizer } = library as unknown as Pick<
    typeof import('marked'),
    'Lexer' | 'Tokenizer'
>

function costsTooMuch(markdown: string, maxWork: number): boolean {
    const limits = { maxWork, maxDepth: MAX_DEPTH, cell: CELL, tag: TAG }
    const tokenizer = createMeter(Tokenizer, limits)
    return isStopped(() => new Lexer({ gfm: true, tokenizer }).lex(markdown))
}

const isTooDeep = (node: Node, depth = 0): boolean =>
    depth > MAX_DEPTH || node.children.some(child => isTooDeep(child, depth + 1))

const isValid = (node: Node): boolean =>
    node.type.validContent(node.content) && node.children.every(isValid)

const asPlainText = (markdown: string): JSONContent[] =>
    markdown
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))

/**
 * A text that would stop the page, or that stops the parser, shows as it is, and nobody can edit it (`UnreadableText`).
 * When only the result is wrong, each block is read alone, and only a bad one becomes plain text.
 */
export function readMarkdown(markdown: string, reader: MarkdownReader): JSONContent {
    const { read, split, schema, onError, maxWork = MAX_WORK } = reader

    function nodeOf(content: JSONContent[]): Node | null {
        try {
            return schema.nodeFromJSON({ type: 'doc', content })
        } catch {
            return null
        }
    }

    function blocksOf(part: string): JSONContent[] {
        const { content = [] } = read(part)
        const node = nodeOf(content)
        return content.length === 0 || (node && isValid(node)) ? content : asPlainText(part)
    }

    function lock(problem: MarkdownProblem['problem']): JSONContent {
        const { length } = markdown
        onError(new Error('the editor cannot edit a Markdown'), { problem, length })
        return { type: 'doc', content: [{ type: UNREADABLE, attrs: { markdown } }] }
    }

    try {
        if (costsTooMuch(markdown, maxWork)) return lock('cost')
        const { content = [] } = read(markdown)
        // The editor makes the empty paragraph of an empty document itself.
        if (content.length === 0) return { type: 'doc', content }
        const node = nodeOf(content)
        if (node && isTooDeep(node)) return lock('depth')
        if (node && isValid(node)) return { type: 'doc', content }
        const blocks = split(markdown).flatMap(blocksOf)
        const { length } = markdown
        const error = new Error('the editor shows a part of a Markdown as plain text')
        onError(error, { problem: 'content', length })
        return { type: 'doc', content: blocks }
    } catch {
        // Its message can have a text of the user
        return lock('parser')
    }
}
