// @vitest-environment happy-dom
import { makeMessage, readEditorMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import type { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { createRichPageHost, type PageSurface, type RichPageHost } from './rich-page-host'
import { startEditorPage } from './webview/page'

/** The real page behind a pipe that takes 5 ms each way, as a web view does. */
let page: ReturnType<typeof startEditorPage> | null
let host: RichPageHost
let sent: { type: string; payload: unknown }[]
const focus = vi.fn()
const onKey = vi.fn()
const onLink = vi.fn()
const onFilesLeft = vi.fn()
const fileUrl = vi.fn(async (id: string) => `https://s.example/${id}`)

const DELAY = 5
const pass = (ms = 100) => vi.advanceTimersByTimeAsync(ms)

function boot() {
    const root = document.createElement('div')
    document.body.replaceChildren(root)
    const own: ReturnType<typeof startEditorPage> = startEditorPage({
        root,
        post: message => {
            const data = JSON.stringify(message)
            setTimeout(() => {
                const read = readEditorMessage(data)
                if (page === own && read) host.receive(read)
            }, DELAY)
        },
        onError: (message, error) => {
            throw new Error(message, { cause: error })
        },
    })
    page = own
}

const surface = (generation: number, text: string, more: Partial<PageSurface> = {}) => ({
    generation,
    config: {
        placeholder: '',
        editable: true,
        triggers: [],
        hasSubmitShortcut: false,
        hasLinkShortcut: false,
        variables: {},
        editorInstanceId: 'rich-1',
    },
    format: 'markdown' as const,
    text,
    triggerItems: [],
    autofocus: false,
    ...more,
})

const post = (message: object) => {
    if (!page) return false
    const own = page
    const data = JSON.stringify(message)
    sent.push(JSON.parse(data))
    setTimeout(() => {
        if (page === own) own.receive(data)
    }, DELAY)
    return true
}

function show(next: PageSurface) {
    host.update(next)
    post(makeMessage('app', 'init', host.init()))
}

function editorNow(): Editor {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector('.ProseMirror')
    if (!dom?.editor) throw new Error('the page has no editor')
    return dom.editor
}
const type = (text: string) => {
    const editor = editorNow()
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)
}
const sentOf = (type: string) =>
    sent.filter(message => message.type === type).map(({ payload }) => payload)

function saveOf(generation: number) {
    const texts = host.handleOf(generation, false).readToSave('markdown', true)
    if (!texts) throw new Error('the editor was never there')
    return texts
}

function crash() {
    page?.destroy()
    page = null
    host.lose()
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    sent = []
    host = createRichPageHost({ post, focus, fileUrl, onKey, onLink, onFilesLeft })
    boot()
})
afterEach(() => {
    page?.destroy()
    page = null
    vi.useRealTimers()
})

describe('the text', () => {
    test('of now, as Markdown, as HTML and as text', async () => {
        show(surface(1, '**a** b'))
        await pass()
        expect(host.mounted()).toBe(1)
        type('c')
        const handle = host.handleOf(1, false)
        const texts = Promise.all([handle.getMarkdown(), handle.getHTML(), handle.getText()])
        await pass()
        expect(await texts).toEqual(['**a** bc', '<p><strong>a</strong> bc</p>', 'a bc'])
    })

    test('in the call is the last one that the page sent, and a listener hears of each', async () => {
        const handle = host.handleOf(1, false)
        expect(handle.readNow('markdown')).toBeNull()
        show(surface(1, '**a** b'))
        await pass()
        const changed = vi.fn()
        const stop = handle.onChange(changed)
        type('c')
        await pass(250)
        expect(changed).toHaveBeenCalledOnce()
        const now = { html: '<p><strong>a</strong> bc</p>', text: '**a** bc' }
        expect(handle.readNow('markdown')).toEqual(now)

        // It is there with the answer, and not a moment later
        const read = handle.replaceStart('<p>x</p>', 'markdown').then(() => handle.readNow('html'))
        await pass()
        expect(await read).toEqual({ html: '<p>xc</p>', text: '<p>xc</p>' })
        stop()
        changed.mockClear()
        type('d')
        await pass(250)
        expect(changed).not.toHaveBeenCalled()
        crash()
        expect(handle.readNow('html')?.text).toBe('<p>xcd</p>')
    })

    test('a read and a set that come too early wait for the editor', async () => {
        const handle = host.handleOf(1, false)
        handle.setContent('<p>x</p>')
        const text = handle.getMarkdown()
        show(surface(1, 'a'))
        await pass()
        expect(await text).toBe('x')
    })

    test('a read never passes a set, also while the page builds the editor', async () => {
        const handle = host.handleOf(1, false)
        handle.setContent('<p>x</p>')
        show(surface(1, 'a'))
        const first = handle.getMarkdown()
        handle.setMarkdown('y')
        const second = handle.getMarkdown()
        expect(host.mounted()).toBeNull()
        await pass()
        expect([await first, await second]).toEqual(['x', 'y'])
        expect(sentOf('set')).toHaveLength(2)
    })

    test('no key press is lost between the last read and the next surface', async () => {
        show(surface(1, 'a'))
        await pass()
        type('b')
        const saved = saveOf(1)
        await vi.advanceTimersByTimeAsync(DELAY - 1)
        type('c')
        await vi.advanceTimersByTimeAsync(1)
        // The page has the read and not yet the next surface
        show(surface(2, 'next'))
        type('d')
        await pass()
        expect(await saved.text).toBe('abc')
        expect(await saved.html).toBe('<p>abc</p>')
        const next = host.handleOf(2, false).getMarkdown()
        await pass()
        expect(await next).toBe('nextd')
    })

    test('a quick change to another surface and back gives each its own text', async () => {
        show(surface(1, 'one'))
        await pass()
        type('!')
        const first = saveOf(1).text
        show(surface(2, 'two'))
        const second = host.handleOf(2, false).getMarkdown()
        show(surface(3, 'three'))
        await pass()
        expect(await first).toBe('one!')
        // The page builds each editor in turn, so the second one can still be read
        expect(await second).toBe('two')
        const third = host.handleOf(3, false).getMarkdown()
        await pass()
        expect(await third).toBe('three')
    })

    test('for a save comes from the last text when the page stopped, and else there is none', async () => {
        const handle = host.handleOf(1, false)
        expect(handle.readToSave('markdown', true)).toBeNull()
        show(surface(1, '* one'))
        await pass()
        editorNow().commands.insertContentAt(6, ' two')
        await pass(300)
        const waiting = saveOf(1)
        crash()
        for (const { text, html } of [waiting, saveOf(1)]) {
            expect(await text).toBe('- one two')
            expect(await html).toBe('<ul><li><p>one two</p></li></ul>')
        }
        expect(await handle.readStart('markdown')).toBe('- one')
        boot()
        show(surface(2, 'two'))
        await pass()
        expect(handle.readToSave('markdown', true)).toBeNull()
    })

    test('a page that hangs gives the last text only to a surface that goes away', async () => {
        show(surface(1, 'one'))
        await pass()
        vi.spyOn(page ?? { receive: () => {} }, 'receive').mockImplementation(() => {})
        const stays = host.handleOf(1, false).readToSave('markdown', false)
        const failure = Promise.all([
            expect(stays?.text).rejects.toThrow('did not answer'),
            expect(stays?.html).rejects.toThrow('did not answer'),
        ])
        const goes = saveOf(1).text
        await pass(4000)
        await failure
        expect(await goes).toBe('one')
    })

    test('a page has 10 s to load, and from then 3 s to answer', async () => {
        const failed = vi.fn()
        const read = () => host.handleOf(1, false).getHTML().catch(failed)
        void read()
        await pass(9900)
        expect(failed).not.toHaveBeenCalled()
        await pass(200)
        expect(failed).toHaveBeenCalledOnce()
        void read()
        await pass(8000)
        host.update(surface(1, '<p>one</p>', { format: 'html' }))
        // The page is told to build its editor, and it says nothing
        host.init()
        await pass(2900)
        expect(failed).toHaveBeenCalledOnce()
        await pass(200)
        expect(failed).toHaveBeenCalledTimes(2)
        expect(failed.mock.calls[1]?.[0]).toHaveProperty('message', 'the editor did not answer')
    })

    test('a read from before the load has more time too while the page reads a long Markdown', async () => {
        const failed = vi.fn()
        void host.handleOf(1, false).getHTML().catch(failed)
        await pass(8000)
        host.update(surface(1, 'one'))
        host.init()
        await pass(19_900)
        expect(failed).not.toHaveBeenCalled()
        await pass(200)
        expect(failed).toHaveBeenCalledOnce()
    })

    test('a read behind a long Markdown has more time when both waited for the editor', async () => {
        const own = page
        if (!own) throw new Error('no page')
        const receive = own.receive
        const handle = host.handleOf(1, false)
        handle.setMarkdown('two')
        const text = handle.getMarkdown()
        show(surface(1, '<p>one</p>', { format: 'html' }))
        await pass(DELAY)
        vi.spyOn(own, 'receive').mockImplementation(data => setTimeout(() => receive(data), 10_000))
        await pass(10_100)
        expect(await text).toBe('two')
    })

    test('has more time while the page reads a long Markdown, and not after it', async () => {
        const own = page
        if (!own) throw new Error('no page')
        const receive = own.receive
        // The page does nothing else in this time, so the messages behind the text wait too
        const late = (data: Parameters<typeof receive>[0]) =>
            setTimeout(() => receive(data), 10_000)
        vi.spyOn(own, 'receive').mockImplementation(late)
        const handle = host.handleOf(1, false)

        show(surface(1, 'one'))
        const first = handle.getMarkdown()
        await pass(10_100)
        expect(await first).toBe('one')

        handle.setMarkdown('two')
        const second = handle.getMarkdown()
        await pass(10_100)
        expect(await second).toBe('two')

        // Nobody asks after this one
        handle.setMarkdown('three')
        await pass(10_100)
        const failure = expect(handle.getMarkdown()).rejects.toThrow('did not answer')
        await pass(4000)
        await failure
    })

    test('of a new editor has no more time because of a text for the one before', async () => {
        show(surface(1, 'one'))
        await pass()
        show(surface(2, 'two'))
        await pass()
        // The page drops it: that editor is gone
        host.handleOf(2, false).setMarkdown('late')
        show(surface(3, 'three'))
        await pass()
        vi.spyOn(page ?? { receive: () => {} }, 'receive').mockImplementation(() => {})
        const read = host.handleOf(3, false).getMarkdown()
        const failure = expect(read).rejects.toThrow('did not answer')
        await pass(4000)
        await failure
    })

    test('of a page that starts again with the last text has no more time: there is no Markdown to read', async () => {
        show(surface(1, 'one'))
        await pass()
        crash()
        boot()
        vi.spyOn(page ?? { receive: () => {} }, 'receive').mockImplementation(() => {})
        show(surface(1, 'one'))
        const failed = vi.fn()
        void host.handleOf(1, false).getMarkdown().catch(failed)
        await pass(2900)
        expect(failed).not.toHaveBeenCalled()
        await pass(200)
        expect(failed).toHaveBeenCalledOnce()
        expect(failed.mock.calls[0]?.[0]).toHaveProperty('message', 'the editor did not answer')
    })

    test('a box that was emptied while the page is gone comes back empty', async () => {
        show(surface(1, 'sent'))
        await pass()
        crash()
        const emptied = await host.handleOf(1, false).replaceStart('', 'markdown')
        expect(emptied).toEqual({ text: '', hasTyped: false })
        boot()
        show(surface(1, 'sent'))
        await pass()
        expect(editorNow().getText()).toBe('')
    })

    test('the handle of an old surface changes nothing, and reads nothing', async () => {
        show(surface(1, 'one'))
        await pass()
        const old = host.handleOf(1, false)
        show(surface(2, 'two'))
        old.setContent('<p>bad</p>')
        await expect(old.getMarkdown()).rejects.toThrow('gone')
        expect(await old.getSelection()).toBeNull()
        await pass()
        const text = host.handleOf(2, false).getMarkdown()
        await pass()
        expect(await text).toBe('two')
    })

    test('a page that hangs or stops gives no empty text', async () => {
        show(surface(1, 'one'))
        await pass()
        const read = host.handleOf(1, false).getMarkdown()
        const failure = expect(read).rejects.toThrow('gone')
        crash()
        await failure
        boot()
        show(surface(1, 'one'))
        await pass()
        page = null
        const own = host.handleOf(1, false).getMarkdown()
        await expect(own).rejects.toThrow('gone')
    })
})

describe('a page that stops', () => {
    test('comes back with the text, the start and the right to go on', async () => {
        show(surface(1, 'one'))
        await pass()
        type(' two')
        await pass(300)
        crash()
        expect(host.mounted()).toBeNull()
        boot()
        show(surface(1, 'one'))
        await pass()
        expect(host.mounted()).toBe(1)
        const handle = host.handleOf(1, false)
        const texts = Promise.all([handle.getMarkdown(), handle.readStart('markdown')])
        await pass()
        expect(await texts).toEqual(['one two', 'one'])
    })

    test('the text of one surface never comes into another', async () => {
        show(surface(1, 'one'))
        await pass()
        type(' secret')
        await pass(300)
        crash()
        boot()
        show(surface(2, 'two'))
        await pass()
        expect(editorNow().getText()).toBe('two')
    })
})

describe('the configuration', () => {
    test('goes to the page when it changes, and one time', async () => {
        const first = surface(1, 'a')
        show(first)
        host.update({ ...first, config: { ...first.config, label: 'Early' } })
        await pass()
        expect(sentOf('configure')).toHaveLength(1)
        host.update({ ...first, config: { ...first.config, label: 'Early' } })
        expect(sentOf('configure')).toHaveLength(1)
        await pass()
        expect(editorNow().view.dom.getAttribute('aria-label')).toBe('Early')
    })

    test('the names of a trigger go again only when they change, or to a new page', async () => {
        const withNames = (generation: number, label: string) =>
            surface(generation, '', {
                triggerItems: [{ triggerId: 'people', items: [{ id: 'u1', label }] }],
            })
        show(withNames(1, 'Ada'))
        await pass()
        host.update(withNames(1, 'Ada'))
        show(withNames(2, 'Ada'))
        await pass()
        expect(sentOf('trigger-items')).toHaveLength(1)
        host.update(withNames(2, 'Ada L.'))
        expect(sentOf('trigger-items')).toHaveLength(2)
        crash()
        boot()
        show(withNames(2, 'Ada L.'))
        await pass()
        expect(sentOf('trigger-items')).toHaveLength(3)
    })
})

test('the focus waits for the editor, and a new page does not take it by itself', async () => {
    show(surface(1, 'a', { autofocus: true }))
    expect(focus).not.toHaveBeenCalled()
    await pass()
    expect(focus.mock.calls).toEqual([['end']])
    crash()
    boot()
    show(surface(1, 'a', { autofocus: true }))
    await pass()
    expect(focus).toHaveBeenCalledOnce()

    show(surface(2, 'b'))
    host.handleOf(2, false).focus({ x: 1, y: 2 })
    host.handleOf(1, false).focus('start')
    expect(focus).toHaveBeenCalledOnce()
    await pass()
    expect(focus.mock.calls.slice(1)).toEqual([[{ x: 1, y: 2 }]])
})

test('a key counts only for the surface in which it was pressed', async () => {
    show(surface(1, 'a'))
    await pass()
    const press = () =>
        editorNow().view.dom.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
    press()
    await pass()
    expect(onKey.mock.calls).toEqual([['escape']])
    press()
    show(surface(2, 'b'))
    await pass()
    expect(onKey).toHaveBeenCalledOnce()
})

test('the files that the page does not take come to the app', () => {
    const left = { names: ['a.png'], count: 1, hasFolder: false, hasLostPictures: false }
    host.receive(makeMessage('app', 'files-left', left))
    for (const names of ['a.png', ['a', 'b', 'c', 'd'], ['a'.repeat(999)]]) {
        host.receive(makeMessage('app', 'files-left', { ...left, names }))
    }
    expect(onFilesLeft.mock.calls).toEqual([[left]])
})

test('a link of a text that nobody edits, and an error of the page, come to the app', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    host.receive(makeMessage('app', 'link', { address: 'https://example.com' }))
    host.receive(makeMessage('app', 'link', { address: 1 }))
    expect(onLink.mock.calls).toEqual([['https://example.com']])
    const error = { doing: 'document/set', name: 'RangeError', message: 'secret' }
    host.receive(makeMessage('app', 'page-error', error))
    expect(logged).toHaveBeenCalledOnce()
    expect(JSON.stringify(logged.mock.calls)).toContain('RangeError')
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret')
    logged.mockRestore()
})

describe('an image', () => {
    test('of the text gets its address', async () => {
        show(surface(1, '![Cat](/api/files/f\\_1)'))
        await pass()
        expect(fileUrl.mock.calls).toEqual([['f_1']])
        expect(document.querySelector('.ProseMirror img')?.getAttribute('src')).toBe(
            'https://s.example/f_1'
        )
    })

    test('that the text does not name gets none, until the text names it', async () => {
        show(surface(1, 'f1 /api/files/f12'))
        await pass()
        host.receive(makeMessage('app', 'image-wanted', { id: 'f1', isRetry: false }))
        host.receive(makeMessage('app', 'image-wanted', { id: 'x|.*', isRetry: false }))
        await pass()
        expect(fileUrl).not.toHaveBeenCalled()
        post(makeMessage('format', 'insert-image', { src: '/api/files/f1' }))
        await pass(300)
        expect(new Set(fileUrl.mock.calls.flat())).toEqual(new Set(['f1']))
    })

    test('with no address shows its text, and the address is never in the log', async () => {
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        fileUrl.mockRejectedValueOnce(new Error('not_found'))
        show(surface(1, '![Cat](/api/files/f1)'))
        await pass()
        expect(sentOf('image-address')).toEqual([{ id: 'f1', address: null }])
        expect(warned).toHaveBeenCalledOnce()
        warned.mockRestore()
    })
})

describe('a shared document', () => {
    function shared(text: string) {
        const document = new Y.Doc()
        const paragraph = new Y.XmlElement('paragraph')
        paragraph.insert(0, [new Y.XmlText(text)])
        document.getXmlFragment('note').insert(0, [paragraph])
        const awareness = new Awareness(document)
        const user = { id: 'u1', name: 'Ada', color: 'red' }
        awareness.setLocalState({ user })
        const textNow = () => document.getXmlFragment('note').toString()
        return {
            document,
            awareness,
            textNow,
            collab: { document, field: 'note', awareness, user },
        }
    }

    test('goes both ways', async () => {
        const { document, textNow, collab, awareness } = shared('hello')
        show(surface(1, 'not this', { collab }))
        await pass()
        expect(editorNow().getText()).toBe('hello')
        type('!')
        await pass()
        expect(textNow()).toContain('hello!')
        const more = new Y.XmlElement('paragraph')
        more.insert(0, [new Y.XmlText('more')])
        document.getXmlFragment('note').insert(1, [more])
        await pass()
        expect(editorNow().getText()).toContain('more')
        awareness.destroy()
    })

    test('what the user types at a quick change goes into the right document', async () => {
        const one = shared('one')
        const two = shared('two')
        show(surface(1, '', { collab: one.collab }))
        await pass()
        show(surface(2, '', { collab: two.collab }))
        show(surface(3, 'three'))
        // The page still has the first one
        type('!')
        await vi.advanceTimersByTimeAsync(DELAY * 2)
        // Its time to go: nothing of `three` is in a shared document
        type('?')
        await pass()
        expect(one.textNow()).toContain('one!')
        expect(one.textNow()).not.toContain('?')
        expect(two.textNow()).toBe('<paragraph>two</paragraph>')
        for (const { awareness } of [one, two]) awareness.destroy()
    })

    test('a second init of one generation leaves no listener of the first on the document', async () => {
        const { document, collab, awareness } = shared('hello')
        host.update(surface(1, '', { collab }))
        // The page stopped before it got this one, and the app does not know it yet
        host.init()
        show(surface(1, '', { collab }))
        await pass()
        const before = sentOf('update').length
        document.getXmlFragment('note').insert(1, [new Y.XmlElement('paragraph')])
        expect(sentOf('update')).toHaveLength(before + 1)
        awareness.destroy()
    })

    test('a page that stops takes the caret of the user away, and the text is still there', async () => {
        const { awareness, collab } = shared('hello')
        show(surface(1, '', { collab }))
        await pass()
        const cursor = { anchor: { a: 1 }, head: { a: 1 } }
        host.receive(makeMessage('awareness', 'cursor', { cursor }))
        expect(awareness.getLocalState()?.cursor).toEqual(cursor)
        crash()
        expect(awareness.getLocalState()?.cursor).toBeNull()
        boot()
        show(surface(1, '', { collab }))
        await pass()
        expect(editorNow().getText()).toBe('hello')
        awareness.destroy()
    })
})
