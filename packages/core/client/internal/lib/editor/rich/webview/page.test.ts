// @vitest-environment happy-dom
import {
    eventWith,
    fileOf,
    type Given,
} from '@tinycld/core/client/internal/lib/file-drop/test-transfer'
import { type EditorMessage, makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { decodeUpdate, encodeUpdate } from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import type { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { filesLeftSchema, type PageConfig, type PageContent, type ReadRequest } from './messages'
import { startEditorPage } from './page'

const CONFIG: PageConfig = {
    placeholder: 'Write',
    editable: true,
    triggers: [],
    hasSubmitShortcut: false,
    hasLinkShortcut: false,
    variables: {},
    editorInstanceId: 'rich-1',
}

const markdown = (text: string): PageContent => ({ is: 'text', format: 'markdown', text })

let page: ReturnType<typeof startEditorPage>
let posted: EditorMessage[]
let onError: ReturnType<typeof vi.fn<(message: string, error: unknown) => void>>

beforeEach(() => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    document.body.replaceChildren(root)
    posted = []
    onError = vi.fn()
    page = startEditorPage({
        root,
        post: message => posted.push(JSON.parse(JSON.stringify(message))),
        onError,
    })
})

afterEach(() => {
    page.destroy()
    vi.useRealTimers()
})

const send = (message: EditorMessage) => page.receive(JSON.stringify(message))
const start = (generation: number, content: PageContent, config: Partial<PageConfig> = {}) =>
    send(makeMessage('app', 'init', { generation, config: { ...CONFIG, ...config }, content }))
const configure = (generation: number, config: Partial<PageConfig>) =>
    send(makeMessage('app', 'configure', { generation, config: { ...CONFIG, ...config } }))

const ofType = (type: string) => posted.filter(message => message.type === type)
const lastOf = (type: string) => ofType(type).at(-1)?.payload

function editorNow(): Editor {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector('.ProseMirror')
    if (!dom?.editor) throw new Error('the page has no editor')
    return dom.editor
}
const type = (text: string) => {
    const editor = editorNow()
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)
}

function ask(type: string, payload: object): unknown {
    const before = posted.length
    send(makeMessage('document', type, payload, 'r1'))
    const answers = posted.slice(before).filter(({ type }) => type === 'result')
    expect(answers.length).toBeLessThanOrEqual(1)
    if (answers[0]) expect(answers[0].requestId).toBe('r1')
    return answers[0]?.payload
}
const read = (generation: number, wanted: ReadRequest['wanted'], save?: 'save' | 'last') =>
    ask('read', { generation, wanted, isSave: save !== undefined, isLast: save === 'last' })

describe('init', () => {
    test('builds the editor, and tells the host', () => {
        start(1, markdown('a **b**'))
        expect(lastOf('editor-mounted')).toEqual({ generation: 1 })
        expect(read(1, ['markdown', 'html', 'text'])).toEqual({
            texts: ['a **b**', '<p>a <strong>b</strong></p>', 'a b'],
        })
        vi.runOnlyPendingTimers()
        expect(lastOf('stateUpdate')).toMatchObject({ generation: 1, isEmpty: false })
    })

    test('nothing of the new editor comes before the message that it is there', () => {
        start(1, markdown('a'))
        vi.runOnlyPendingTimers()
        posted = []
        // The image asks for its address, and the text is measured, while the editor is built
        start(2, markdown('![Cat](/api/files/f1)'))
        expect(posted[0]?.type).toBe('editor-mounted')
        expect(ofType('image-wanted')).toHaveLength(1)
    })

    test('the same and an older generation do nothing: the user typed in the meantime', () => {
        start(2, markdown('a'))
        type('b')
        start(2, markdown('a'))
        start(1, markdown('old'))
        expect(read(2, ['markdown'])).toEqual({ texts: ['ab'] })
        expect(ofType('editor-mounted')).toHaveLength(1)
    })

    test('a message with another shape does nothing', () => {
        send(makeMessage('app', 'init', { generation: 1, content: 'a' }))
        page.receive('no json')
        page.receive({ type: 'init' })
        expect(posted).toEqual([])
        expect(onError).not.toHaveBeenCalled()
    })
})

describe('the text', () => {
    test('a read of another generation gets no answer', () => {
        start(2, markdown('a'))
        expect(read(1, ['markdown'])).toBeUndefined()
    })

    test('a set takes the place of the text', () => {
        start(1, markdown('a'))
        send(makeMessage('document', 'set', { generation: 1, format: 'html', text: '<p>x</p>' }))
        expect(read(1, ['markdown', 'start-markdown'])).toEqual({ texts: ['x', 'x'] })
    })

    test('a key press between the first read and the replace is in the text', () => {
        start(1, markdown('a'))
        type('b')
        expect(read(1, ['start-markdown'])).toEqual({ texts: ['a'] })
        type('c')
        const replace = { generation: 1, format: 'markdown', html: '<p>kept</p>' }
        expect(ask('replace', replace)).toEqual({ text: 'kept', hasTyped: true })
        expect(read(1, ['markdown'])).toEqual({ texts: ['keptbc'] })
    })

    test('a key press after a save stays when the box is made empty', () => {
        start(1, markdown(''))
        type('sent')
        expect(read(1, ['markdown'], 'save')).toEqual({ texts: ['sent'] })
        type('!')
        const replace = { generation: 1, format: 'markdown', html: '' }
        expect(ask('replace', replace)).toEqual({ text: '', hasTyped: true })
        expect(read(1, ['markdown'])).toEqual({ texts: ['!'] })
    })

    test('a set-link with the caret in a link changes the whole link', () => {
        start(1, markdown('[label](https://a.example)'))
        editorNow().commands.setTextSelection(3)
        send(makeMessage('format', 'set-link', 'https://b.example'))
        expect(read(1, ['markdown'])).toEqual({ texts: ['[label](https://b.example)'] })
    })
})

describe('the next surface', () => {
    test('gets what the user types after the last read of the one before', () => {
        start(1, markdown('a'))
        type('b')
        expect(read(1, ['markdown'], 'last')).toEqual({ texts: ['ab'] })
        type('**c**')
        type('d')
        start(2, markdown('next'))
        expect(read(2, ['text', 'start-markdown'])).toEqual({ texts: ['next**c**d', 'next'] })
    })

    test('gets nothing with no last read, or when nobody can type in it', () => {
        start(1, markdown('a'))
        type('b')
        start(2, markdown('next'))
        expect(read(2, ['markdown'], 'last')).toEqual({ texts: ['next'] })
        type('c')
        start(3, markdown('parked'), { editable: false })
        expect(read(3, ['markdown'])).toEqual({ texts: ['parked'] })
    })

    test('has the focus at once', () => {
        start(1, markdown('a'))
        send(makeMessage('app', 'focus', 'end'))
        expect(editorNow().isFocused).toBe(true)
        start(2, markdown('b'))
        expect(editorNow().isFocused).toBe(true)
    })
})

describe('configure', () => {
    test('changes the colors, the name and the right to write in the same editor', () => {
        start(1, markdown('a'))
        const before = editorNow()
        const variables = { '--editor-text-color': 'red' }
        configure(1, { variables, label: 'Notes', editable: false })
        expect(editorNow()).toBe(before)
        expect(before.isEditable).toBe(false)
        expect(before.view.dom.getAttribute('aria-label')).toBe('Notes')
        const { style } = document.documentElement
        expect(style.getPropertyValue('--editor-text-color')).toBe('red')
        start(2, markdown('b'))
        expect(style.getPropertyValue('--editor-text-color')).toBe('')
    })

    test('another placeholder is another editor, with the text, the start and the caret', () => {
        start(1, markdown('one'))
        type(' two')
        editorNow().commands.setTextSelection(3)
        const before = editorNow()
        configure(1, { placeholder: 'Other' })
        expect(editorNow()).not.toBe(before)
        expect(editorNow().state.selection.from).toBe(3)
        expect(read(1, ['markdown', 'start-markdown'])).toEqual({ texts: ['one two', 'one'] })
    })
})

describe('a page that starts again', () => {
    test('goes on with the last text that the host got', () => {
        start(1, markdown('one'))
        type(' two')
        vi.advanceTimersByTime(300)
        const { document, start: startText } = Object(lastOf('last-text'))
        page.destroy()
        page = startEditorPage({
            root: window.document.body,
            post: message => posted.push(JSON.parse(JSON.stringify(message))),
            onError,
        })
        start(1, { is: 'last', document, start: startText })
        expect(read(1, ['markdown', 'start-markdown'])).toEqual({ texts: ['one two', 'one'] })
    })

    test('the host gets the text at once when the editor loses the focus', () => {
        start(1, markdown('one'))
        send(makeMessage('app', 'focus', 'end'))
        type('x')
        posted = []
        editorNow().view.dom.blur()
        expect(ofType('last-text')).toHaveLength(1)
    })

    test('the host has the written text and the start at once, and after another configuration', () => {
        start(1, markdown('* a'))
        expect(lastOf('last-text')).toMatchObject({
            written: { markdown: '- a', html: '<ul><li><p>a</p></li></ul>' },
            writtenStart: { markdown: '- a' },
        })
        const last = editorNow()
        last.commands.insertContentAt(3, 'b')
        configure(1, { placeholder: 'Other' })
        expect(editorNow()).not.toBe(last)
        expect(lastOf('last-text')).toMatchObject({
            written: { markdown: '- ba' },
            writtenStart: { markdown: '- a' },
        })
    })
})

describe('the cost of the last text', () => {
    test('the start is written one time, until it is another text', () => {
        const written = vi.spyOn(JSON, 'stringify')
        // The page writes a document one time as JSON for each `last-text`, for the text and for the start
        const startsWritten = (text: string) =>
            written.mock.calls.filter(([value]) => {
                const block = Object(Object(value).content)[0]
                return Object(Object(block?.content)[0]).text === text
            }).length
        start(1, markdown('start'))
        type('1')
        vi.advanceTimersByTime(300)
        written.mockClear()
        type('2')
        vi.advanceTimersByTime(300)
        type('3')
        vi.advanceTimersByTime(300)
        expect(startsWritten('start')).toBe(0)
        expect(lastOf('last-text')).toMatchObject({
            written: { markdown: 'start123' },
            writtenStart: { markdown: 'start', html: '<p>start</p>' },
        })
        read(1, ['markdown'], 'save')
        type('4')
        vi.advanceTimersByTime(300)
        written.mockRestore()
        expect(lastOf('last-text')).toMatchObject({
            written: { markdown: 'start1234' },
            writtenStart: { markdown: 'start123' },
        })
    })

    test('a set of images sends the text one time', () => {
        start(1, markdown('a'))
        vi.runOnlyPendingTimers()
        posted = []
        const content = ['f1', 'f2', 'f3'].map(id => ({
            type: 'image',
            attrs: { src: `/api/files/${id}` },
        }))
        editorNow().commands.insertContentAt(0, content)
        vi.advanceTimersByTime(300)
        expect(ofType('image-wanted')).toHaveLength(3)
        expect(ofType('last-text')).toHaveLength(1)
        expect(posted.findIndex(({ type }) => type === 'last-text')).toBeLessThan(
            posted.findIndex(({ type }) => type === 'image-wanted')
        )
    })

    test('a name that comes later is also in the start that is written again', () => {
        const trigger = {
            id: 'people',
            char: '@',
            insertTemplate: '[[@{id}]] ',
            insertsMentionNode: true,
        }
        start(1, markdown('Hi [[@u1]]'), { triggers: [trigger] })
        const items = [{ id: 'u1', label: 'Ada' }]
        send(makeMessage('app', 'trigger-items', { triggerId: 'people', items }))
        type('!')
        vi.advanceTimersByTime(300)
        const { written, writtenStart } = Object(lastOf('last-text'))
        expect(written.html).toContain('@Ada')
        expect(writtenStart.html).toContain('@Ada')
    })
})

describe('a press on a link', () => {
    function press() {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true })
        document.querySelector('.ProseMirror a')?.dispatchEvent(event)
        return event
    }

    test('never leaves the page, and tells the host only when nobody edits the text', () => {
        start(1, markdown('[a](https://example.com/x)'))
        expect(press().defaultPrevented).toBe(true)
        expect(ofType('link')).toEqual([])
        configure(1, { editable: false })
        expect(press().defaultPrevented).toBe(true)
        expect(ofType('link').map(({ payload }) => payload)).toEqual([
            { address: 'https://example.com/x' },
        ])
    })
})

describe('a tap that gives the page the focus', () => {
    const touch = () => window.dispatchEvent(new Event('touchstart'))
    const takeFocus = () => window.dispatchEvent(new Event('focus'))
    const click = (selector: string) => {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true })
        document.querySelector(selector)?.dispatchEvent(event)
    }
    const tap = (selector = '.ProseMirror p') => {
        touch()
        takeFocus()
        click(selector)
    }

    test('tells the host, when the text is locked', () => {
        start(1, markdown('a [b](https://example.com/x)'), { editable: false })
        tap()
        expect(ofType('focus-taken')).toHaveLength(1)
        // The page has the focus already
        touch()
        click('.ProseMirror p')
        expect(ofType('focus-taken')).toHaveLength(1)
        configure(1, { editable: true })
        tap()
        expect(ofType('focus-taken')).toHaveLength(1)
    })

    test('says nothing of a link, of a press with no click, or of a focus from before the touch', () => {
        start(1, markdown('a [b](https://example.com/x)'), { editable: false })
        tap('.ProseMirror a')
        expect(ofType('link')).toHaveLength(1)
        touch()
        takeFocus()
        touch()
        click('.ProseMirror p')
        expect(ofType('focus-taken')).toEqual([])
    })
})

test('a Markdown that the page cannot read says why, and stays as it is', () => {
    const text = `${'>'.repeat(200)}secret`
    start(1, markdown(text))
    expect(onError.mock.calls).toEqual([['Markdown: cost', expect.any(Error)]])
    expect(String(onError.mock.calls[0][1])).not.toContain('secret')
    configure(1, { placeholder: 'Another editor' })
    expect(read(1, ['markdown', 'start-markdown'])).toEqual({ texts: [text, text] })
})

test('a Markdown that the web can read can be too much for the page of a phone', () => {
    // About 1.6e9 units of work: each open mark makes the parser read the rest. The web stops at 3e9
    start(1, markdown('*a '.repeat(6000)))
    expect(onError.mock.calls).toEqual([['Markdown: cost', expect.any(Error)]])
})

test('an error says what the page did, and not what the text is', () => {
    start(1, markdown('a'))
    Object.defineProperty(editorNow(), 'commands', {
        get: () => {
            throw new RangeError('Invalid content <secret>')
        },
    })
    send(makeMessage('document', 'set', { generation: 1, format: 'html', text: 'secret' }))
    expect(onError.mock.calls).toEqual([['document/set', expect.any(RangeError)]])
})

describe('files of the user', () => {
    const png = fileOf('a.png', 'image/png')
    /** True when the browser does nothing more with it. */
    function give(type: 'drop' | 'paste', given: Given) {
        const { view } = editorNow()
        // This page has no layout
        vi.spyOn(view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0, affinity: 1 })
        const event = eventWith(type, given)
        view.dom.dispatchEvent(event)
        return event.defaultPrevented
    }

    for (const type of ['drop', 'paste'] as const) {
        test(`a ${type} sends their names to the host, because the page takes no file`, () => {
            start(1, markdown('a'))
            expect(give(type, { files: [png, fileOf('b.pdf')] })).toBe(true)
            expect(lastOf('files-left')).toEqual({
                names: ['a.png', 'b.pdf'],
                count: 2,
                hasFolder: false,
                hasLostPictures: false,
            })
            expect(read(1, ['markdown'])).toEqual({ texts: ['a'] })
        })

        test(`a ${type} is only a text when the file is a picture of that text`, () => {
            start(1, markdown(''))
            give(type, { files: [png], plain: 'two', html: '<p>two</p>' })
            expect(read(1, ['markdown'])).toEqual({ texts: ['two'] })
            expect(ofType('files-left')).toEqual([])
        })
    }

    test('a long list with long names passes the check of the host', () => {
        start(1, markdown('a'))
        const files = Array.from({ length: 500 }, () => fileOf('😀'.repeat(120)))
        give('paste', { files })
        const left = filesLeftSchema.parse(lastOf('files-left'))
        expect(left.count).toBe(500)
        expect(left.names).toHaveLength(3)
    })

    test('a picture on the disk of the user does not come in the text', () => {
        start(1, markdown(''))
        give('paste', { html: '<p>two</p><img src="file:///C:/clip/image001.png">' })
        expect(read(1, ['markdown'])).toEqual({ texts: ['two'] })
        const left = { names: [], count: 0, hasFolder: false, hasLostPictures: true }
        expect(lastOf('files-left')).toEqual(left)
    })
})

describe('an image', () => {
    const picture = () => document.querySelector('.ProseMirror img')

    test('of a stored file shows its text until the host sends the address', () => {
        start(1, markdown('![Cat](/api/files/f1)'))
        expect(ofType('image-wanted').map(({ payload }) => payload)).toEqual([
            { id: 'f1', isRetry: false },
        ])
        expect(picture()).toBeNull()
        expect(document.querySelector('.ProseMirror')?.textContent).toContain('Cat')
        send(makeMessage('app', 'image-address', { id: 'f1', address: 'https://s.example/1' }))
        expect(picture()?.getAttribute('src')).toBe('https://s.example/1')
        expect(read(1, ['markdown'])).toEqual({ texts: ['![Cat](/api/files/f1)'] })
    })

    test('the host knows the text before the question', () => {
        start(1, markdown('a'))
        send(makeMessage('format', 'insert-image', { src: '/api/files/f2', alt: 'Dog' }))
        const types = posted.map(({ type }) => type)
        const asked = types.lastIndexOf('image-wanted')
        expect(asked).toBeGreaterThan(-1)
        expect(types.slice(0, asked)).toContain('last-text')
        const { document } = Object(lastOf('last-text'))
        expect(document).toContain('/api/files/f2')
    })

    test('that got no address asks again when it shows again, one time in a minute', () => {
        const show = (generation: number) => start(generation, markdown('![Cat](/api/files/f1)'))
        show(1)
        send(makeMessage('app', 'image-address', { id: 'f1', address: null }))
        show(2)
        expect(ofType('image-wanted')).toHaveLength(1)
        vi.advanceTimersByTime(61_000)
        show(3)
        show(4)
        expect(ofType('image-wanted')).toHaveLength(2)
        send(makeMessage('app', 'image-address', { id: 'f1', address: 'https://s.example/1' }))
        vi.advanceTimersByTime(61_000)
        show(5)
        expect(ofType('image-wanted')).toHaveLength(2)
        expect(picture()?.getAttribute('src')).toBe('https://s.example/1')
    })

    test('that is broken asks for another address one time in a minute', () => {
        start(1, markdown('![Cat](/api/files/f1)'))
        send(makeMessage('app', 'image-address', { id: 'f1', address: 'https://s.example/1' }))
        vi.advanceTimersByTime(61_000)
        picture()?.dispatchEvent(new Event('error'))
        picture()?.dispatchEvent(new Event('error'))
        expect(ofType('image-wanted').map(({ payload }) => payload)).toEqual([
            { id: 'f1', isRetry: false },
            { id: 'f1', isRetry: true },
        ])
    })
})

test('the host gets the place of the caret only with the focus, and after the height', () => {
    start(1, markdown('a'))
    type('b')
    vi.runOnlyPendingTimers()
    expect(ofType('caret')).toEqual([])
    send(makeMessage('app', 'focus', 'end'))
    vi.runOnlyPendingTimers()
    expect(lastOf('caret')).toEqual({ top: expect.any(Number), bottom: expect.any(Number) })
    const before = ofType('caret').length
    type('c')
    type('d')
    vi.runOnlyPendingTimers()
    expect(ofType('caret')).toHaveLength(before + 1)
})

test('each focus of the host gets one answer, also when the page has the focus already', () => {
    start(1, markdown('a'))
    vi.runOnlyPendingTimers()
    const answers = () => {
        const before = ofType('stateUpdate').length
        send(makeMessage('app', 'focus', 'keep'))
        vi.runOnlyPendingTimers()
        return ofType('stateUpdate')
            .slice(before)
            .map(({ payload }) => payload)
    }
    const hasFocus = expect.objectContaining({ isFocused: true, generation: 1 })
    expect(answers()).toEqual([hasFocus])
    expect(answers()).toEqual([hasFocus])
    // A move of the web view: the text loses the focus and gets it back in one step
    window.dispatchEvent(new Event('blur'))
    expect(answers()).toEqual([hasFocus])
})

test('an arrow key that has no place to go in the text does not go to the app', () => {
    start(1, markdown('ab\n\ncd'))
    const editor = editorNow()
    const isStopped = (key: string) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        editor.view.dom.dispatchEvent(event)
        return event.defaultPrevented
    }
    editor.commands.setTextSelection(1)
    expect(['ArrowLeft', 'ArrowRight'].map(isStopped)).toEqual([true, false])
    editor.commands.setTextSelection(2)
    expect(isStopped('ArrowLeft')).toBe(false)
})

test('a focus blurs the text only after the web view lost the focus: it would stop the word that a keyboard writes', () => {
    start(1, markdown('a'))
    const blurs = vi.fn()
    editorNow().view.dom.addEventListener('blur', blurs)
    const focus = () => send(makeMessage('app', 'focus', 'end'))
    focus()
    blurs.mockClear()
    focus()
    expect(blurs).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('blur'))
    focus()
    expect(blurs).toHaveBeenCalledOnce()
    focus()
    expect(blurs).toHaveBeenCalledOnce()
})

/** Bold from a menu that took the focus from the web view, and then the focus that the host gives back. */
function boldFromMenu(from: number, to: number) {
    start(1, markdown('one two'))
    const editor = editorNow()
    send(makeMessage('app', 'focus', 'end'))
    editor.commands.setTextSelection({ from, to })
    vi.runOnlyPendingTimers()
    window.dispatchEvent(new Event('blur'))
    send(makeMessage('format', 'toggle-bold', null))
    send(makeMessage('app', 'focus', 'keep'))
    vi.runOnlyPendingTimers()
    return editor
}

test('a command from a menu changes the text that was selected before, and the selection stays', () => {
    const editor = boldFromMenu(1, 4)
    expect(editor.getHTML()).toContain('<strong>one</strong> two')
    expect(editor.state.selection).toMatchObject({ from: 1, to: 4 })
    expect(editor.isFocused).toBe(true)
})

test('Bold from a menu with no selection counts for the next letter', () => {
    const editor = boldFromMenu(4, 4)
    expect(editor.state.selection.from).toBe(4)
    editor.view.dispatch(editor.state.tr.insertText('M'))
    expect(editor.getHTML()).toContain('one<strong>M</strong> two')
})

/**
 * What the web view of Android does when it loses the focus: it puts the caret at the end of the selection, and after that
 * the window gets its `blur`. ProseMirror hears of the caret by an event of its own, so before or after the `blur`.
 */
describe('a selection that the web view ends when it loses the focus', () => {
    // A command that throws changes nothing, and that is what many tests here expect
    afterEach(() => {
        expect(onError).not.toHaveBeenCalled()
    })

    const blur = () => window.dispatchEvent(new Event('blur'))
    const collapse = () => {
        const { state, view } = editorNow()
        const end = Selection.findFrom(state.doc.resolve(state.selection.to), -1, true)
        if (!end) throw new Error('no text for the caret')
        view.dispatch(state.tr.setSelection(end))
    }
    const LOSSES: Record<string, () => void> = {
        'before the blur': () => {
            collapse()
            blur()
        },
        'after the blur': () => {
            blur()
            collapse()
        },
    }
    const select = (from: number, to: number, text = 'one two') => {
        start(1, markdown(text))
        const editor = editorNow()
        send(makeMessage('app', 'focus', 'end'))
        window.dispatchEvent(new Event('focus'))
        vi.runOnlyPendingTimers()
        editor.commands.setTextSelection({ from, to })
        vi.advanceTimersByTime(1000)
        return editor
    }
    const bold = () => send(makeMessage('format', 'toggle-bold', null))
    const keepFocus = () => {
        send(makeMessage('app', 'focus', 'keep'))
        window.dispatchEvent(new Event('focus'))
        vi.advanceTimersByTime(1000)
    }

    test.each(Object.keys(LOSSES))('a command puts it back, with the caret %s', order => {
        const editor = select(1, 4)
        LOSSES[order]()
        vi.advanceTimersByTime(10_000)
        expect(editor.state.selection.empty).toBe(true)
        bold()
        keepFocus()
        expect(editor.getHTML()).toContain('<strong>one</strong> two')
        expect(editor.state.selection).toMatchObject({ from: 1, to: 4 })
        // And for the next menu too
        LOSSES[order]()
        send(makeMessage('format', 'toggle-italic', null))
        expect(editor.getHTML()).toContain('<strong><em>one</em></strong> two')
    })

    test.each(Object.keys(LOSSES))('a link goes on the selected word, with the caret %s', order => {
        const editor = select(5, 8)
        LOSSES[order]()
        send(makeMessage('format', 'set-link', 'https://example.com'))
        keepFocus()
        expect(editor.getHTML()).toMatch(
            /<p>one <a [^>]*href="https:\/\/example.com"[^>]*>two<\/a>/
        )
        expect(editor.state.selection).toMatchObject({ from: 5, to: 8 })
    })

    test('a focus alone does not put it back, and the next command does', () => {
        const editor = select(1, 4)
        LOSSES['after the blur']()
        keepFocus()
        expect(editor.state.selection.empty).toBe(true)
        bold()
        expect(editor.getHTML()).toContain('<strong>one</strong> two')
    })

    const press = (type: string) =>
        editorNow().view.dom.dispatchEvent(new Event(type, { bubbles: true }))
    const ENDS: Record<string, () => void> = {
        'the user touches the text': () => press('pointerdown'),
        'the user presses a key': () => press('keydown'),
        'the user types with the soft keyboard': () => press('beforeinput'),
        'the user moves the caret': () => {
            window.dispatchEvent(new Event('focus'))
            editorNow().commands.setTextSelection(6)
        },
        'the app puts the caret at a place': () => send(makeMessage('app', 'focus', 'start')),
        'the app sets another text': () =>
            send(
                makeMessage('document', 'set', {
                    generation: 1,
                    format: 'markdown',
                    text: 'one two',
                })
            ),
        'the next edit begins': () => start(2, markdown('one two')),
    }
    test.each(
        Object.keys(ENDS).flatMap(end => Object.keys(LOSSES).map(order => [end, order] as const))
    )('it is gone when %s, with the caret %s', (end, order) => {
        select(1, 4)
        LOSSES[order]()
        ENDS[end]()
        bold()
        expect(editorNow().state.selection.empty).toBe(true)
        expect(editorNow().getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    // The browser moves the caret after the touch, so no listener of the touch can tell this caret from a lost selection
    test('it is gone when the caret of a touch comes just before the blur', () => {
        const editor = select(1, 4)
        press('pointerdown')
        editor.commands.setTextSelection(6)
        vi.advanceTimersByTime(20)
        blur()
        bold()
        expect(editor.state.selection).toMatchObject({ from: 6, to: 6 })
        expect(editor.getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    test.each(Object.keys(LOSSES))('a selection made backwards, with the caret %s', order => {
        // With no focus in the text: else happy-dom, which has no backwards selection, turns it forwards at once
        start(1, markdown('one two'))
        const editor = editorNow()
        editor.view.dispatch(
            editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4, 1))
        )
        expect(editor.state.selection).toMatchObject({ anchor: 4, head: 1 })
        LOSSES[order]()
        bold()
        expect(editor.getHTML()).toContain('<strong>one</strong> two')
        expect(editor.state.selection).toMatchObject({ from: 1, to: 4 })
    })

    test.each(Object.keys(LOSSES))('all of the text stays selected, with the caret %s', order => {
        const editor = select(1, 4)
        editor.commands.selectAll()
        vi.advanceTimersByTime(1000)
        LOSSES[order]()
        bold()
        expect(editor.getHTML()).toContain('<strong>one two</strong>')
    })

    const READ_ONLY: Record<string, () => void> = {
        'by a new config': () => configure(1, { editable: false }),
        'by a command': () => send(makeMessage('format', 'set-editable', false)),
    }
    test.each(Object.keys(READ_ONLY))('a command changes no text that is locked %s', how => {
        const editor = select(1, 4)
        LOSSES['after the blur']()
        READ_ONLY[how]()
        bold()
        expect(editor.getHTML()).toBe('<p>one two</p>')
        // The same for a selection that is still there
        editor.commands.setTextSelection({ from: 5, to: 8 })
        bold()
        expect(editor.getHTML()).toBe('<p>one two</p>')
        expect(onError).not.toHaveBeenCalled()
    })

    test.each(Object.keys(LOSSES))('another configuration keeps it, with the caret %s', order => {
        select(5, 8)
        LOSSES[order]()
        configure(1, { placeholder: 'Other' })
        vi.advanceTimersByTime(1000)
        bold()
        keepFocus()
        expect(editorNow().getHTML()).toContain('one <strong>two</strong>')
        expect(editorNow().state.selection).toMatchObject({ from: 5, to: 8 })
        expect(onError).not.toHaveBeenCalled()
    })

    test('another configuration drops it when other text is at its place', () => {
        const people = {
            id: 'people',
            char: '@',
            insertTemplate: '[[@{id}]] ',
            insertsMentionNode: true,
        }
        start(1, markdown('[[@u1|Ada]] one two'), { triggers: [people] })
        send(makeMessage('app', 'focus', 'end'))
        vi.runOnlyPendingTimers()
        editorNow().commands.setTextSelection({ from: 7, to: 10 })
        vi.advanceTimersByTime(1000)
        LOSSES['after the blur']()
        // With no trigger the mention is its token as text, and the places after it are others
        configure(1, { triggers: [] })
        bold()
        expect(editorNow().getText()).toContain('[[@u1|Ada]] one two')
        expect(editorNow().getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    const LINKED = '[one](https://a.example) two'
    const selection = () => ask('selection', { generation: 1 })
    const activeLink = () => {
        vi.runOnlyPendingTimers()
        return Object(lastOf('stateUpdate')).activeLink
    }

    test.each(Object.keys(LOSSES))('the app reads it and its link, with the caret %s', order => {
        select(1, 8, LINKED)
        LOSSES[order]()
        expect(activeLink()).toBe('https://a.example')
        expect(selection()).toEqual({ from: 1, to: 8 })
        // What the link dialog does with "Apply" and no change
        send(makeMessage('format', 'set-link', activeLink()))
        expect(editorNow().getHTML()).toMatch(
            /<a [^>]*href="https:\/\/a.example"[^>]*>one two<\/a>/
        )
    })

    test('after a touch the app reads the caret again, also when the caret does not move', () => {
        select(1, 8, LINKED)
        LOSSES['after the blur']()
        expect(activeLink()).toBe('https://a.example')
        press('pointerdown')
        expect(activeLink()).toBeNull()
        expect(selection()).toEqual({ from: 8, to: 8 })
    })

    test('a caret that the user puts at the end of the selection is no lost selection', () => {
        const editor = select(1, 4)
        collapse()
        vi.advanceTimersByTime(1000)
        blur()
        bold()
        expect(editor.state.selection.empty).toBe(true)
        expect(editor.getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    const change = (run: (tr: Transaction) => Transaction) => {
        const { state, view } = editorNow()
        view.dispatch(run(state.tr))
    }
    test.each<[string, (tr: Transaction) => Transaction, string]>([
        ['before it', tr => tr.insertText('XX', 1), 'XXone <strong>two</strong> six'],
        ['just before it', tr => tr.insertText('XX', 5), 'one XX<strong>two</strong> six'],
        ['just after it', tr => tr.insertText('XX', 8), 'one <strong>two</strong>XX six'],
    ])('a change %s moves it', (_name, run, html) => {
        const editor = select(5, 8, 'one two six')
        LOSSES['after the blur']()
        change(run)
        bold()
        expect(editor.getHTML()).toContain(html)
    })

    test.each<[string, (tr: Transaction) => Transaction]>([
        ['replaces it', tr => tr.insertText('new', 5, 8)],
        ['replaces its first letter', tr => tr.insertText('new', 5, 6)],
        ['puts a letter in it', tr => tr.insertText('X', 6)],
        ['takes a part of it away', tr => tr.delete(4, 6)],
    ])('it is gone when a change %s', (_name, run) => {
        const editor = select(5, 8, 'one two six')
        LOSSES['after the blur']()
        change(run)
        bold()
        expect(editor.getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    // With no focus in the text: happy-dom has no selection around an image, and the editor would read a caret at once
    const selectImage = (text = 'one\n\n![a](https://example.com/a.png)\n\ntwo') => {
        start(1, markdown(text))
        const editor = editorNow()
        let at = -1
        editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'image') at = pos
        })
        editor.commands.setNodeSelection(at)
        return { editor, at }
    }

    test('a selected image stays selected, with the caret in the block after it', () => {
        const { editor, at } = selectImage()
        const after = Selection.findFrom(editor.state.selection.$to, 1, true)
        if (!after) throw new Error('no text after the image')
        editor.view.dispatch(editor.state.tr.setSelection(after))
        blur()
        bold()
        expect(editor.state.selection).toBeInstanceOf(NodeSelection)
        expect(editor.state.selection.from).toBe(at)
    })

    test('an image is left when the caret of a touch comes just before the blur', () => {
        const { editor } = selectImage()
        press('pointerdown')
        editor.commands.setTextSelection(editor.state.doc.content.size - 1)
        vi.advanceTimersByTime(20)
        blur()
        bold()
        expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
        expect(onError).not.toHaveBeenCalled()
    })

    // Android puts a caret after an image that ends the text, at a place where no text can be
    test('a selected image that ends the text stays selected', () => {
        const { editor, at } = selectImage('one\n\n![a](https://example.com/a.png)')
        const { doc } = editor.state
        const gap = new GapCursor(doc.resolve(editor.state.selection.to))
        editor.view.dispatch(editor.state.tr.setSelection(gap))
        expect(doc.lastChild?.type.name).toBe('image')
        blur()
        bold()
        expect(editor.state.selection).toBeInstanceOf(NodeSelection)
        expect(editor.state.selection.from).toBe(at)
        expect(onError).not.toHaveBeenCalled()
    })

    test.each(Object.keys(LOSSES))('a selected image stays selected, with the caret %s', order => {
        const { editor, at } = selectImage()
        LOSSES[order]()
        expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
        // The command does nothing with an image, and the selection is back
        bold()
        expect(editor.state.selection).toBeInstanceOf(NodeSelection)
        expect(editor.state.selection.from).toBe(at)
        LOSSES[order]()
        change(tr => tr.delete(at, at + 1))
        bold()
        expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
        expect(onError).not.toHaveBeenCalled()
    })
})

describe('the list of a trigger', () => {
    const trigger = {
        id: 'people',
        char: '@',
        insertTemplate: '[[@{id}]] ',
        insertsMentionNode: true,
    }

    test.each<[string, () => void]>([
        ['by a new config', () => configure(1, { triggers: [trigger], editable: false })],
        ['by a command', () => send(makeMessage('format', 'set-editable', false))],
    ])('closes when the text is locked %s', async (_how, lock) => {
        start(1, markdown('Hi'), { triggers: [trigger] })
        const items = [{ id: 'u1', label: 'Ada' }]
        send(makeMessage('app', 'trigger-items', { triggerId: 'people', items }))
        send(makeMessage('app', 'focus', 'end'))
        type(' @')
        await vi.advanceTimersByTimeAsync(10)
        expect(ofType('show-popover')).toHaveLength(1)
        lock()
        await vi.advanceTimersByTimeAsync(10)
        expect(ofType('popover-exited')).toHaveLength(1)
        expect(onError).not.toHaveBeenCalled()
    })

    test.each([
        [true, 'Hi @Ada'],
        [false, 'Hi @'],
    ])('with the right to write %s, a press on a row gives "%s"', async (editable, text) => {
        start(1, markdown('Hi'), { triggers: [trigger] })
        const items = [{ id: 'u1', label: 'Ada' }]
        send(makeMessage('app', 'trigger-items', { triggerId: 'people', items }))
        send(makeMessage('app', 'focus', 'end'))
        type(' @')
        await vi.advanceTimersByTimeAsync(10)
        const list = ofType('show-popover').at(-1)
        configure(1, { triggers: [trigger], editable })
        const select = { action: 'select', payload: { itemId: 'u1' } }
        send(makeMessage('ui', 'popover-result', select, list?.requestId))
        expect(editorNow().getText().trim()).toBe(text)
        expect(onError).not.toHaveBeenCalled()
    })
})

describe('the keys that the host handles', () => {
    const press = (key: string, more: object = {}) => {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...more,
        })
        editorNow().view.dom.dispatchEvent(event)
    }

    test('Escape and the submit go to the host', () => {
        start(3, markdown('a'), { hasSubmitShortcut: true })
        press('Escape')
        press('Enter', { ctrlKey: true, metaKey: true })
        press('Enter', { ctrlKey: true })
        expect(ofType('key').map(({ payload }) => payload)).toContainEqual({
            generation: 3,
            key: 'escape',
        })
        expect(ofType('key').map(({ payload }) => payload)).toContainEqual({
            generation: 3,
            key: 'submit',
        })
    })

    test('the link key only when a toolbar listens', () => {
        start(1, markdown('a'))
        press('k', { ctrlKey: true })
        expect(ofType('key')).toEqual([])
        configure(1, { hasLinkShortcut: true })
        press('k', { ctrlKey: true })
        expect(lastOf('key')).toEqual({ generation: 1, key: 'link' })
    })
})

describe('a shared document', () => {
    function shared() {
        const doc = new Y.Doc()
        const text = new Y.XmlText('hello')
        const paragraph = new Y.XmlElement('paragraph')
        paragraph.insert(0, [text])
        doc.getXmlFragment('note').insert(0, [paragraph])
        const state = encodeUpdate(Y.encodeStateAsUpdate(doc))
        return { doc, text, content: { is: 'shared', field: 'note', state } as const }
    }

    test('goes both ways, and comes back to nobody', () => {
        const { doc, text, content } = shared()
        start(1, content)
        expect(read(1, ['text'])).toEqual({ texts: ['hello'] })
        expect(ofType('update')).toEqual([])
        doc.on('update', update =>
            send(makeMessage('yjs', 'update', { update: encodeUpdate(update) }))
        )
        text.insert(5, ' you')
        expect(read(1, ['text'])).toEqual({ texts: ['hello you'] })
        expect(ofType('update')).toEqual([])

        type('!')
        const [update] = ofType('update')
        const copy = new Y.Doc()
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
        Y.applyUpdate(copy, decodeUpdate(Object(update?.payload).update))
        expect(copy.getXmlFragment('note').toString()).toContain('hello you!')
    })

    test('a change of another person ends the selection of before a menu', () => {
        const { doc, text, content } = shared()
        start(1, content)
        doc.on('update', update =>
            send(makeMessage('yjs', 'update', { update: encodeUpdate(update) }))
        )
        const editor = editorNow()
        editor.commands.setTextSelection({ from: 1, to: 6 })
        window.dispatchEvent(new Event('blur'))
        text.insert(0, 'oh ')
        editor.commands.setTextSelection(9)
        send(makeMessage('format', 'toggle-bold', null))
        expect(editor.getText()).toBe('oh hello')
        expect(editor.getHTML()).not.toContain('<strong>')
        expect(onError).not.toHaveBeenCalled()
    })

    test('takes no text of the host, and the page sends no copy of it', () => {
        start(1, shared().content)
        send(makeMessage('document', 'set', { generation: 1, format: 'html', text: '<p>x</p>' }))
        ask('replace', { generation: 1, format: 'html', html: '' })
        expect(read(1, ['text'])).toEqual({ texts: ['hello'] })
        type('!')
        vi.advanceTimersByTime(300)
        expect(ofType('last-text')).toEqual([])
    })
})
