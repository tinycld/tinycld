// No DOM here: the environment of the test is Node, as a native app, which has no `document` too.
import { richTextCopy } from '@tinycld/core/client/lib/editor/rich/rich-text-copy'
import { expect, test } from 'vitest'
import * as Y from 'yjs'

type Attributes = Record<string, string | number>

function element(
    name: string,
    attributes: Attributes,
    ...content: Array<Y.XmlElement | Y.XmlText>
) {
    const made = new Y.XmlElement(name)
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value as string)
    made.insert(0, content)
    return made
}

function textOf(value: string, marks?: Record<string, object>) {
    const made = new Y.XmlText()
    made.applyDelta([{ insert: value, attributes: marks }])
    return made
}

async function markdownOf(...blocks: Y.XmlElement[]) {
    const doc = new Y.Doc()
    doc.getXmlFragment('prosemirror').insert(0, blocks)
    const copy = await richTextCopy('prosemirror', 'Notes a/b')(doc)
    return { ...copy, text: new TextDecoder().decode(copy.bytes) }
}

test('a copy of a document is its Markdown', async () => {
    expect(typeof document).toBe('undefined')
    const copy = await markdownOf(
        element('heading', { level: 2 }, textOf('A heading')),
        element('paragraph', {}, textOf('bold', { bold: {} })),
        element('bulletList', {}, element('listItem', {}, element('paragraph', {}, textOf('one')))),
        element('paragraph', {}, element('tinycldMention', { userId: 'u1', name: 'Ann' }))
    )
    expect(copy.text).toBe('## A heading\n\n**bold**\n\n- one\n\n[[@u1|Ann]]')
    expect(copy.fileName).toBe('Notes a b.md')
    expect(copy.mimeType).toBe('text/markdown')
})

test('a copy of an empty document is empty', async () => {
    expect((await markdownOf()).text).toBe('')
})

test('a document with a node that the editor does not have is an error, not a shorter copy', async () => {
    await expect(markdownOf(element('chart', {}))).rejects.toThrow('chart')
})
