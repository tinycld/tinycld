/** Documents and editors for the tests of the Markdown. */
import { Editor, type JSONContent } from '@tiptap/core'
import { afterEach } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import { buildRichEditorExtensions } from './extensions'

const openEditors: Editor[] = []

afterEach(() => {
    for (const editor of openEditors.splice(0)) editor.destroy()
})

/** The extensions of an editor that makes a mention node from a token. */
export function mentionExtensions() {
    return buildRichEditorExtensions({
        triggers: [
            {
                id: 'm',
                char: '@',
                allItems: [],
                insertTemplate: '[[@{id}]] ',
                insertsMentionNode: true,
                onStateChange: () => {},
            },
        ],
    })
}

/** A string is Markdown. */
export function makeEditor(
    content: JSONContent | string,
    extensions = buildRichEditorExtensions()
): Editor {
    const editor = new Editor({
        element: document.createElement('div'),
        extensions,
        content,
        ...(typeof content === 'string' ? { contentType: 'markdown' as const } : {}),
    })
    openEditors.push(editor)
    return editor
}

const marked = (type: string, value: string, attrs?: JSONContent['attrs']): JSONContent => ({
    type: 'text',
    text: value,
    marks: [attrs ? { type, attrs } : { type }],
})

export const text = (value: string): JSONContent => ({ type: 'text', text: value })
export const code = (value: string) => marked('code', value)
export const bold = (value: string) => marked('bold', value)
export const link = (value: string, href = 'https://example.com/a', title: string | null = null) =>
    marked('link', value, { href, title })
export const image = (attrs: Record<string, string>): JSONContent => ({ type: 'image', attrs })
export const mention = (name: string): JSONContent => ({
    type: 'tinycldMention',
    attrs: { userId: 'u1', name },
})
export const hardBreak: JSONContent = { type: 'hardBreak' }
export const codeBlock = (value: string, language: string | null = null): JSONContent => ({
    type: 'codeBlock',
    attrs: { language },
    content: [text(value)],
})
export const paragraph = (...content: JSONContent[]): JSONContent => ({
    type: 'paragraph',
    content,
})
export const heading = (...content: JSONContent[]): JSONContent => ({
    type: 'heading',
    attrs: { level: 2 },
    content,
})
export const quote = (...content: JSONContent[]): JSONContent => ({ type: 'blockquote', content })
export const list = (
    type: 'bulletList' | 'orderedList',
    ...content: JSONContent[]
): JSONContent => ({ type, content: [{ type: 'listItem', content }] })
export const taskList = (...content: JSONContent[]): JSONContent => ({
    type: 'taskList',
    content: [{ type: 'taskItem', attrs: { checked: false }, content }],
})
export const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

/** A table of two columns with the content in the first cell of its second row. */
export function tableOf(...content: JSONContent[]): JSONContent {
    const cell = (type: string, ...inner: JSONContent[]) => ({ type, content: inner })
    return doc({
        type: 'table',
        content: [
            {
                type: 'tableRow',
                content: [
                    cell('tableHeader', paragraph(text('h'))),
                    cell('tableHeader', paragraph(text('i'))),
                ],
            },
            {
                type: 'tableRow',
                content: [cell('tableCell', ...content), cell('tableCell', paragraph(text('z')))],
            },
        ],
    })
}

/** Document -> Markdown -> document -> Markdown. */
export function roundTrip(source: JSONContent, makeExtensions = () => buildRichEditorExtensions()) {
    const first = makeEditor(source, makeExtensions())
    const markdown = getEditorMarkdown(first)
    const second = makeEditor(markdown, makeExtensions())
    return {
        markdown,
        before: first.getJSON(),
        after: second.getJSON(),
        again: getEditorMarkdown(second),
    }
}
