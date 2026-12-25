// @vitest-environment happy-dom
//
// Tiptap needs a DOM to mount an editor; core's suite defaults to node.
import { serializeMentionToken } from '@tinycld/core/shared/internal/lib/mention-token'
import { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildRichEditorExtensions } from './extensions'
import { resetMentionLabels, setMentionLabels } from './mention-node'

// The mention node shows a NAME while storing an ID. Both halves matter: the
// name is what makes a description readable, and the id is what the server
// reads to notify someone. A bug in either direction is silent — a mention
// that renders correctly but serializes wrong notifies nobody.

const TRIGGER = 'recipes-mention'
const PEOPLE = [
    { id: 'u1', label: 'Ada Lovelace' },
    { id: 'u2', label: 'Grace Hopper' },
]

const openEditors: Editor[] = []

/** An editor that loads the markdown, so the plugin changes its tokens. */
function load(markdown: string) {
    const editor = new Editor({
        element: document.createElement('div'),
        extensions: buildRichEditorExtensions({
            triggers: [
                {
                    id: TRIGGER,
                    char: '@',
                    allItems: PEOPLE,
                    insertTemplate: '[[@{id}]] ',
                    insertsMentionNode: true,
                    onStateChange: () => {},
                },
            ],
        }),
    })
    openEditors.push(editor)
    editor.commands.setContent(markdown, { contentType: 'markdown' as never })
    return editor
}

describe('mention labels', () => {
    beforeEach(() => {
        resetMentionLabels()
        setMentionLabels(TRIGGER, PEOPLE)
    })

    afterEach(() => {
        for (const editor of openEditors.splice(0)) editor.destroy()
    })

    it('shows the name of each known id', () => {
        expect(load('[[@u1]] and [[@u2]]').getText()).toBe('@Ada Lovelace and @Grace Hopper')
    })

    // The editor serializes through markdown, where `[` is syntax, so a stored
    // token can be escaped.
    it('matches the backslash-escaped spelling markdown produces', () => {
        expect(load('hi \\[\\[@u1\\]\\]').getText()).toBe('hi @Ada Lovelace')
    })

    it('falls back to a placeholder for an unknown id with no name', () => {
        expect(load('hi [[@ghost]]').getText()).toBe('hi @someone')
    })

    // A person who leaves does not un-say the sentence that named them.
    it('uses the name in the token when the roster does not know the id', () => {
        expect(load('hi [[@gone|Grace Hopper]]').getText()).toBe('hi @Grace Hopper')
    })

    // The roster is live, so a rename shows up without rewriting stored text.
    it('prefers the live roster over the name baked into the token', () => {
        expect(load('hi [[@u1|Old Name]]').getText()).toBe('hi @Ada Lovelace')
    })

    it('keeps the id on the node', () => {
        expect(load('[[@u1]]').getHTML()).toContain('data-mention-id="u1"')
    })

    // The editor of one trigger must not take names from the roster of another.
    it('scopes labels to the triggers of its editor', () => {
        setMentionLabels('other', [{ id: 'u9', label: 'Wrong Person' }])
        expect(load('[[@u9]]').getText()).toBe('@someone')
    })

    describe('the wire token', () => {
        it('omits the name when there is none', () => {
            expect(serializeMentionToken('u1')).toBe('[[@u1]]')
        })

        it('carries the name when there is one', () => {
            expect(serializeMentionToken('u1', 'Ada Lovelace')).toBe('[[@u1|Ada Lovelace]]')
        })

        // `]` and `|` would end the token early and spill the rest of the name
        // into the document as visible text. Percent-encoded, not backslashed:
        // markdown strips a backslash before the token is ever matched.
        it('encodes delimiters a user could type into their own name', () => {
            const token = serializeMentionToken('gone', 'a]b|c')
            expect(token).toBe('[[@gone|a%5Db%7Cc]]')
            expect(load(token).getText()).toBe('@a]b|c')
        })

        it('round-trips a percent sign without corrupting it', () => {
            expect(load(serializeMentionToken('gone', '100%5D')).getText()).toBe('@100%5D')
        })
    })

    it('leaves a body with no tokens untouched', () => {
        expect(load('nothing here').getText()).toBe('nothing here')
    })
})
