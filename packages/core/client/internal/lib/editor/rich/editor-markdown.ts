/**
 * The markdown of an editor, with code spans that keep their text.
 *
 * `editor.getMarkdown()` puts one backtick on each side of a code text, also
 * when the text holds a backtick. The result can then not be read again: the
 * string does not say where such a span ends, so no repair of the string is
 * safe. The document does say it.
 *
 * An extension cannot write the fence: the library renders a mark around a
 * placeholder, so `renderMarkdown` of a mark never sees the text. So each code
 * text leaves a copy of the document as a placeholder, and its correct span
 * replaces the placeholder after the serialization.
 */
import type { Editor, JSONContent } from '@tiptap/core'

const PRIVATE_USE_FIRST = 0xe000
const PRIVATE_USE_LAST = 0xf8ff

/** The code span of CommonMark for a text. */
function codeSpan(text: string): string {
    const runs = text.match(/`+/g) ?? []
    const fence = '`'.repeat(Math.max(0, ...runs.map(run => run.length)) + 1)
    // A reader removes one space from each side of a span that has a space on
    // both sides and is not all spaces. A backtick at an edge would join the
    // fence.
    const losesSpaces = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== ''
    const needsPadding = losesSpaces || text.startsWith('`') || text.endsWith('`')
    const padding = needsPadding ? ' ' : ''
    return `${fence}${padding}${text}${padding}${fence}`
}

/**
 * Makes one placeholder for each distinct span: a character that the document
 * does not hold, as many times as the span is long. The equal length keeps the
 * column widths that the serializer computes for a table.
 */
function createPlaceholders(source: JSONContent) {
    const content = JSON.stringify(source)
    const placeholders = new Map<string, string>()
    let code = PRIVATE_USE_FIRST

    function placeholderFor(span: string): string {
        const known = placeholders.get(span)
        if (known) return known
        while (code <= PRIVATE_USE_LAST && content.includes(String.fromCharCode(code))) code++
        if (code > PRIVATE_USE_LAST) {
            throw new Error('the document has too many distinct code spans')
        }
        const placeholder = String.fromCharCode(code++).repeat(span.length)
        placeholders.set(span, placeholder)
        return placeholder
    }

    function restore(markdown: string): string {
        let out = markdown
        for (const [span, placeholder] of placeholders) {
            out = out.split(placeholder).join(span)
        }
        return out
    }

    return { placeholderFor, restore }
}

function hideCodeSpans(
    node: JSONContent,
    placeholderFor: (span: string) => string,
    isInTable: boolean
): JSONContent {
    if (node.type === 'text' && node.marks?.some(mark => mark.type === 'code')) {
        // A pipe ends a table cell also inside a code span.
        const text = isInTable ? (node.text ?? '').replace(/\|/g, '\\|') : (node.text ?? '')
        return {
            ...node,
            text: placeholderFor(codeSpan(text)),
            marks: node.marks.filter(mark => mark.type !== 'code'),
        }
    }
    if (!node.content) return node
    const inTable = isInTable || node.type === 'table'
    return {
        ...node,
        content: node.content.map(child => hideCodeSpans(child, placeholderFor, inTable)),
    }
}

/** Use this, not `editor.getMarkdown()`, to store or compare the content. */
export function getEditorMarkdown(editor: Editor): string {
    const source = editor.getJSON()
    const manager = editor.markdown
    if (!manager) throw new Error('the editor has no Markdown extension')
    const { placeholderFor, restore } = createPlaceholders(source)
    return restore(manager.serialize(hideCodeSpans(source, placeholderFor, false)))
}
