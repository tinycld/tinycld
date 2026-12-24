/** What the editor shows for a Markdown that it cannot read: the plain text, so that the next save does not lose it. */
import { costsTooMuch } from '@tinycld/core/client/internal/lib/markdown/parse-cost'
import type { JSONContent } from '@tiptap/core'
import type { Node, Schema } from '@tiptap/pm/model'

/** The page and the writer call themselves for each level, and HTML can have many. */
const MAX_DEPTH = 100

/** The error and the values have no text of the user. */
export type ReportMarkdown = (error: Error, extra: Record<string, unknown>) => void

/** For an editor with no log. The page of the native editor sends each error that nobody takes to the app. */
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
}

const isValid = (node: Node, depth = 0): boolean =>
    depth <= MAX_DEPTH &&
    node.type.validContent(node.content) &&
    node.children.every(child => isValid(child, depth + 1))

const asPlainText = (markdown: string): JSONContent[] =>
    markdown
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))

/**
 * When the text as a whole cannot be read, each block is read alone, and only a bad one becomes plain text. A text that
 * would stop the page is plain text as a whole, as in the read view: 50 KB of `<em>` with no end need 10 s.
 */
export function readMarkdown(markdown: string, reader: MarkdownReader): JSONContent {
    const { read, split, schema, onError } = reader
    const problems = new Set<string>()

    function blocksOf(part: string): JSONContent[] | null {
        try {
            const { content = [] } = read(part)
            // The editor makes the empty paragraph of an empty document itself.
            if (content.length === 0) return content
            if (isValid(schema.nodeFromJSON({ type: 'doc', content }))) return content
            problems.add('content')
        } catch (error) {
            // Its message can have a text of the user
            problems.add(error instanceof Error ? error.name : 'unknown')
        }
        return null
    }

    function partsOf(): string[] {
        try {
            return split(markdown)
        } catch {
            return [markdown]
        }
    }

    const isTooMuch = costsTooMuch(markdown)
    const whole = isTooMuch ? null : blocksOf(markdown)
    if (whole) return { type: 'doc', content: whole }

    if (isTooMuch) problems.add('cost')
    // The search for the blocks costs as much as the parser
    const content = isTooMuch
        ? asPlainText(markdown)
        : partsOf().flatMap(part => blocksOf(part) ?? asPlainText(part))
    onError(new Error('the editor shows a part of a Markdown as plain text'), {
        problems: [...problems].join(', '),
        length: markdown.length,
    })
    return { type: 'doc', content }
}
