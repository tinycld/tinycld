// @vitest-environment happy-dom
//
// What another person says about themself and their cursor comes with no check, also from one who can only read.
import { PERSON_NAME_MOST } from '@tinycld/core/client/internal/lib/presence-people'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'
import { Editor } from '@tiptap/core'
import { afterEach, expect, test, vi } from 'vitest'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { buildRichEditorExtensions } from './extensions'

const FIELD = 'prosemirror'
const BEA = { id: 'u-bea', name: 'Bea', color: '#305500' }

const closers: Array<() => void> = []

afterEach(() => {
    for (const close of closers.splice(0).reverse()) close()
    vi.restoreAllMocks()
})

/** The timers of the caret plugin and of ProseMirror. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 20))

/** The editor of one person, and another person who is in the same document. */
async function twoPeople() {
    const doc = new Y.Doc()
    const awareness = new Awareness(doc)
    const otherDoc = new Y.Doc()
    const otherAwareness = new Awareness(otherDoc)
    doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== 'other') Y.applyUpdate(otherDoc, update, 'own')
    })
    otherDoc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== 'own') Y.applyUpdate(doc, update, 'other')
    })
    const element = document.body.appendChild(document.createElement('div'))
    const user = { id: 'u-ann', name: 'Ann', color: colorForUser('u-ann') }
    const editor = new Editor({
        element,
        extensions: buildRichEditorExtensions({
            collab: { document: doc, field: FIELD, awareness, user },
        }),
    })
    closers.push(() => {
        editor.destroy()
        element.remove()
        awareness.destroy()
        otherAwareness.destroy()
    })
    editor.commands.insertContent('one')
    await settle()

    const fragment = otherDoc.getXmlFragment(FIELD)
    const text = () => (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText
    const say = async (state: Record<string, unknown>) => {
        otherAwareness.setLocalState(state)
        applyAwarenessUpdate(
            awareness,
            encodeAwarenessUpdate(otherAwareness, [otherDoc.clientID]),
            'other'
        )
        await settle()
    }
    const cursorAt = (index: number) => {
        const position = Y.createRelativePositionFromTypeIndex(text(), index)
        const json = Y.relativePositionToJSON(position)
        return { anchor: json, head: json }
    }
    return { doc, otherDoc, editor, element, say, text, cursorAt }
}

const caretOf = (element: Element) => element.querySelector('.collaboration-carets__caret')
const labelOf = (element: Element) => element.querySelector('.collaboration-carets__label')

/** A position in a root of the document that is not the one of the editor. */
function elsewhere(doc: Y.Doc) {
    doc.getText('elsewhere').insert(0, 'xx')
    const position = Y.createRelativePositionFromTypeIndex(doc.getText('elsewhere'), 1)
    const json = Y.relativePositionToJSON(position)
    return { anchor: json, head: json }
}

const missing = { client: 424242, clock: 7 }
const BAD_CURSORS: [string, (doc: Y.Doc) => unknown][] = [
    ['an empty object', () => ({})],
    ['a number', () => 5],
    ['a text', () => 'here'],
    ['null ends', () => ({ anchor: null, head: null })],
    ['empty ends', () => ({ anchor: {}, head: {} })],
    ['only one end', doc => ({ anchor: elsewhere(doc).anchor })],
    ['another root', elsewhere],
    ['a root that is not there', () => ({ anchor: { tname: 'no' }, head: { tname: 'no' } })],
    ['an item that is not there', () => ({ anchor: { item: missing }, head: { item: missing } })],
    ['a type that is not there', () => ({ anchor: { type: missing }, head: { type: missing } })],
    ['ids that are no ids', () => ({ anchor: { item: 'x' }, head: { type: 4 } })],
]

test.each(BAD_CURSORS)('a cursor with %s stops no update', async (_name, cursorOf) => {
    const { doc, otherDoc, editor, element, say, text } = await twoPeople()
    await say({ user: BEA, cursor: cursorOf(otherDoc) })

    text().insert(3, ' two')
    await settle()
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' three')
    await settle()

    const whole = 'one two three'
    expect(editor.getText()).toBe(whole)
    expect(element.textContent?.replace(/Bea/, '')).toContain(whole)
    expect(doc.getXmlFragment(FIELD).toString()).toBe(`<paragraph>${whole}</paragraph>`)
})

test('a good cursor shows, with its name and color', async () => {
    const warn = vi.spyOn(console, 'warn')
    const { element, say, cursorAt } = await twoPeople()
    await say({ user: { ...BEA, color: 'hsl(120, 100%, 25%)' }, cursor: cursorAt(1) })

    expect(labelOf(element)?.textContent).toBe('Bea')
    expect(caretOf(element)?.getAttribute('style')).toBe('border-color: #008000')
    // The plugin takes only six digits, and writes a warning for another color
    expect(warn).not.toHaveBeenCalled()
})

test('a CSS text as the color is not used', async () => {
    const { element, say, cursorAt } = await twoPeople()
    const color = '#000000; background-image: url(https://example.com/a)'
    await say({ user: { ...BEA, color }, cursor: cursorAt(1) })

    expect(element.innerHTML).not.toContain('example.com')
    expect(labelOf(element)?.getAttribute('style')).toMatch(/^background-color: #[0-9a-f]{6}$/)
})

test('a long name is cut', async () => {
    const { element, say, cursorAt } = await twoPeople()
    await say({ user: { ...BEA, name: 'B'.repeat(5_000) }, cursor: cursorAt(1) })

    expect(labelOf(element)?.textContent).toHaveLength(PERSON_NAME_MOST)
})

test.each([
    ['no user', undefined],
    ['a text as the user', 'Bea'],
    ['a number as the name', { id: 'u', name: 7 }],
])('a state with %s has no caret', async (_name, user) => {
    const { element, say, cursorAt } = await twoPeople()
    await say({ user, cursor: cursorAt(1) })

    expect(caretOf(element)).toBeNull()
})
