// @vitest-environment happy-dom
import { Editor, type JSONContent } from '@tiptap/core'
import { afterEach, describe, expect, test } from 'vitest'
import { buildRichEditorExtensions, EditorImage, getEditorMarkdown } from './extensions'

/** The image of a package that does not exist: it is a part of a line, and it has a field of its own. */
const InlineImage = EditorImage.extend({
    inline: true,
    group: 'inline',
    addAttributes() {
        return {
            ...this.parent?.(),
            side: {
                default: null,
                parseHTML: element => element.getAttribute('data-side'),
                renderHTML: ({ side }) => (side ? { 'data-side': side } : {}),
            },
        }
    },
})

let editor: Editor | null = null
afterEach(() => {
    editor?.destroy()
    editor = null
})

function load(content: string, contentType?: 'markdown') {
    editor?.destroy()
    editor = new Editor({
        element: document.createElement('div'),
        extensions: buildRichEditorExtensions({ imageNode: InlineImage }),
        content,
        contentType,
    })
    return editor
}

/** The document as the types of its nodes: `doc(paragraph(text image text))`. */
const shapeOf = ({ type = '', content }: JSONContent): string =>
    content ? `${type}(${content.map(shapeOf).join(' ')})` : type

const LINE = 'doc(paragraph(text image text))'

describe('the image node of a package', () => {
    test('keeps an image between two words in the line, as Markdown', () => {
        const markdown = 'one ![Cat](/api/files/f1 "My cat") two'
        const loaded = load(markdown, 'markdown')
        expect(shapeOf(loaded.getJSON())).toBe(LINE)
        expect(getEditorMarkdown(loaded)).toBe(markdown)
        // Also when the text is set later
        loaded.commands.setContent('a ![b](/c) d', { contentType: 'markdown' })
        expect(shapeOf(loaded.getJSON())).toBe(LINE)
        expect(getEditorMarkdown(loaded)).toBe('a ![b](/c) d')
    })

    test('keeps it in the line as HTML, with the field of the package', () => {
        const html = '<p>one <img data-side="left" src="/api/files/f1" alt="Cat"> two</p>'
        const loaded = load(html)
        expect(shapeOf(loaded.getJSON())).toBe(LINE)
        const again = load(loaded.getHTML())
        expect(shapeOf(again.getJSON())).toBe(LINE)
        expect(again.getJSON().content?.[0]?.content?.[1]).toMatchObject({
            attrs: { src: '/api/files/f1', alt: 'Cat', side: 'left' },
        })
    })

    test.each([
        ['alone', '![a](/b)', 'doc(paragraph(image))'],
        ['two in a line', '![a](/b) ![c](/d)', 'doc(paragraph(image text image))'],
        ['in a heading', '## x ![a](/b) y', 'doc(heading(text image text))'],
        ['in a quote', '> ![a](/b)', 'doc(blockquote(paragraph(image)))'],
        ['in a list', '- ![a](/b)', 'doc(bulletList(listItem(paragraph(image))))'],
        ['after a mark', 'x!![a](/b)', 'doc(paragraph(text image))'],
        ['with a bracket in its text', '![a \\] b](/c)', 'doc(paragraph(image))'],
    ])('makes a correct document of an image %s', (_name, markdown, shape) => {
        const loaded = load(markdown, 'markdown')
        expect(shapeOf(loaded.getJSON())).toBe(shape)
        loaded.state.doc.check()
        expect(getEditorMarkdown(loaded)).toBe(markdown)
    })

    test('an image in a cell of a table stays there', () => {
        const loaded = load('| h |\n|---|\n| x ![a](/b) y |', 'markdown')
        expect(shapeOf(loaded.getJSON())).toContain('tableCell(paragraph(text image text))')
        loaded.state.doc.check()
        const written = getEditorMarkdown(loaded)
        expect(shapeOf(load(written, 'markdown').getJSON())).toContain('text image text')
    })

    test('the view that core gives goes on the node of the package', () => {
        const view = document.createElement('i')
        const extensions = buildRichEditorExtensions({
            imageNode: InlineImage,
            imageNodeView: () => ({ dom: view }),
        })
        const element = document.createElement('div')
        editor = new Editor({ element, extensions, content: '<p>a <img src="/b"> c</p>' })
        expect(shapeOf(editor.getJSON())).toBe(LINE)
        expect(element.contains(view)).toBe(true)
    })
})
