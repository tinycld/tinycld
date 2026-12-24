// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { DropZone } from '@tinycld/core/client/components/DropZone'
import {
    eventWith,
    fileOf,
    type Given,
} from '@tinycld/core/client/internal/lib/file-drop/test-transfer'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { useLayoutEffect } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { h } from '../../../../../../../tests/element'
import { liveEditor } from '../editor-test-surface'
import type { RichEditorResult } from './handle'
import type { UseRichEditorOptions } from './options'
import { useRichEditor } from './use-rich-editor'

/** What each commit gave to the page, in the order of the commits. */
let commits: RichEditorResult[] = []

afterEach(() => {
    cleanup()
    commits = []
    useToastStore.setState({ toasts: [] })
})

function Host(options: UseRichEditorOptions) {
    const result = useRichEditor(options)
    // Before the effect in which Tiptap makes the new editor
    useLayoutEffect(() => {
        commits.push(result)
    })
    return h(result.EditorComponent)
}

const last = () => commits[commits.length - 1]

test('the editor is not ready while it is still the one of the last generation', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>alpha</p>', generation: 0 }))
    const { editor: old } = last()
    commits = []
    rerender(h(Host, { initialContent: '<p>beta</p>', generation: 1 }))
    expect(commits.map(({ isReady }) => isReady)).toContain(false)
    expect(last().isReady).toBe(true)
    for (const { isReady, editor } of commits) expect(isReady).toBe(editor !== old)
    expect(await last().editor.getText()).toBe('beta')
})

// An empty text would be saved over the text of the record
test('a read of an editor that is gone fails', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>alpha</p>', generation: 0 }))
    const { editor } = last()
    const read = editor.getText()
    rerender(h(Host, { generation: 1 }))
    await expect(read).resolves.toBe('alpha')
    await expect(editor.getHTML()).rejects.toThrow()
    await expect(editor.getText()).rejects.toThrow()
    await expect(editor.getMarkdown?.()).rejects.toThrow()
})

test('a read in the call gives the text, until the editor is gone', async () => {
    const { rerender } = render(h(Host, { initialContent: '<p>one</p>', generation: 0 }))
    const { editor } = last()
    let changes = 0
    const stop = editor.onChange(() => {
        changes += 1
    })
    act(() => {
        liveEditor()?.commands.insertContentAt(4, ' **')
    })
    expect(changes).toBe(1)
    expect(editor.readNow('markdown')).toEqual({ html: '<p>one **</p>', text: 'one \\*\\*' })
    stop()
    act(() => {
        liveEditor()?.commands.insertContentAt(4, 'x')
    })
    expect(changes).toBe(1)
    rerender(h(Host, { generation: 1 }))
    expect(editor.readNow('markdown')).toBeNull()

    const collab = { document: new Y.Doc(), field: 'note:1' }
    rerender(h(Host, { collab, generation: 2 }))
    expect(last().editor.readNow('html')).toBeNull()
})

test('the caret in a link is enough to change the whole link', async () => {
    render(h(Host, { initialContent: '<p>a <a href="https://one.example">link</a> b</p>' }))
    act(() => {
        liveEditor()?.commands.setTextSelection(5)
        last().commands.setLink('https://two.example')
    })
    expect(await last().editor.getMarkdown?.()).toBe('a [link](https://two.example) b')
})

// The page sets no color of its own, so without one the text is black, also on the dark theme
test('the text has the color of the theme', () => {
    render(h(Host, { initialContent: '<p>one</p>' }))
    const dom = liveEditor()?.view.dom
    if (!dom) throw new Error('no editor')
    document.documentElement.style.setProperty('--color-foreground', 'green')
    expect(getComputedStyle(dom).color).toBe('green')
})

/** Drags over the editor in a zone. The drop is in `drop-zone.spec.ts`, because this page has no layout. */
function dragOverEditor(options: UseRichEditorOptions, types: string[], itemType: string) {
    const zone = { label: 'Drop here', isEnabled: true, onDrop: () => {} }
    const view = render(h(DropZone, zone, h(Host, { initialContent: '<p>one</p>', ...options })))
    const event = new Event('dragover', { bubbles: true, cancelable: true })
    const items = [{ kind: 'file', type: itemType }]
    Object.defineProperty(event, 'dataTransfer', { value: { types, items, dropEffect: 'move' } })
    act(() => {
        liveEditor()?.view.dom.dispatchEvent(event)
    })
    const isZoneShown = view.queryByText('Drop here') !== null
    cleanup()
    return { isZoneShown, isTaken: event.defaultPrevented }
}

test('a drag of files that the editor does not take is for the zone around it', () => {
    const onImageDrop = () => {}
    const forZone = { isZoneShown: true, isTaken: true }
    expect(dragOverEditor({}, ['Files'], 'image/png')).toEqual(forZone)
    expect(dragOverEditor({ onImageDrop }, ['Files'], 'application/pdf')).toEqual(forZone)
    const forEditor = { isZoneShown: false, isTaken: true }
    expect(dragOverEditor({ onImageDrop }, ['Files'], 'image/png')).toEqual(forEditor)
    expect(dragOverEditor({}, ['text/plain'], 'text/plain')).toEqual(forEditor)
})

describe('files on the editor', () => {
    const png = fileOf('a.png', 'image/png')
    const pdf = fileOf('b.pdf', 'application/pdf')
    const told = () => useToastStore.getState().toasts.map(({ title, body }) => body ?? title)
    const NOT_ADDED = 'b.pdf'

    function editorIn(
        zone: 'enabled' | 'disabled' | 'no',
        { takesImages = true, ...options }: UseRichEditorOptions & { takesImages?: boolean } = {}
    ) {
        const got = { editor: [] as string[], zone: [] as string[] }
        const noteIn = (names: string[]) => (files: File[]) => {
            names.push(...files.map(({ name }) => name))
        }
        const onImageDrop = takesImages ? noteIn(got.editor) : undefined
        const host = h(Host, { initialContent: '<p>one</p>', ...options, onImageDrop })
        const zoneProps = { isEnabled: zone === 'enabled', onDrop: noteIn(got.zone) }
        render(zone === 'no' ? host : h(DropZone, zoneProps, host))
        const view = liveEditor()?.view
        if (!view) throw new Error('no editor')
        // This page has no layout
        vi.spyOn(view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0, affinity: 1 })
        const { dom } = view
        /** True when the browser does nothing more with it. */
        function give(type: 'drop' | 'paste', given: Given) {
            const event = eventWith(type, given)
            act(() => {
                dom.dispatchEvent(event)
            })
            return event.defaultPrevented
        }
        return { got, give, dom, view }
    }

    test('a drop gives the images to the editor and the rest to the zone, each one time', () => {
        const { got, give } = editorIn('enabled')
        expect(give('drop', { files: [png, pdf] })).toBe(true)
        expect(got).toEqual({ editor: ['a.png'], zone: ['b.pdf'] })
        give('drop', { files: [png] })
        expect(got).toEqual({ editor: ['a.png', 'a.png'], zone: ['b.pdf'] })
        give('drop', { files: [pdf] })
        expect(got).toEqual({ editor: ['a.png', 'a.png'], zone: ['b.pdf', 'b.pdf'] })
        expect(told()).toEqual([])
    })

    for (const zone of ['disabled', 'no'] as const) {
        test(`with ${zone} zone, a message names the files of a drop that nobody takes`, () => {
            const { got, give } = editorIn(zone)
            expect(give('drop', { files: [png, pdf] })).toBe(true)
            expect(told()).toEqual([NOT_ADDED])
            // With no answer of the page, the browser opens the file in the place of the app
            expect(give('drop', { files: [pdf] })).toBe(true)
            expect(told()).toEqual([NOT_ADDED, NOT_ADDED])
            expect(got).toEqual({ editor: ['a.png'], zone: [] })
        })
    }

    test('a page with its own drop gets only a drop that has nothing for the editor', () => {
        const { got, give, dom } = editorIn('no')
        const take = vi.fn((event: Event) => event.preventDefault())
        dom.parentElement?.addEventListener('drop', take)
        give('drop', { files: [pdf] })
        expect(take).toHaveBeenCalledOnce()
        expect(told()).toEqual([])
        give('drop', { files: [png, pdf] })
        expect(take).toHaveBeenCalledOnce()
        expect(got.editor).toEqual(['a.png'])
        expect(told()).toEqual([NOT_ADDED])
    })

    test('a folder beside an image gives the message for a folder', () => {
        const { got, give } = editorIn('no')
        give('drop', { files: [png], folders: ['photos'] })
        expect(got.editor).toEqual(['a.png'])
        const titles = useToastStore.getState().toasts.map(({ title }) => title)
        expect(titles).toEqual(['Folders cannot be added'])
    })

    test('a paste gives the images to the editor, and names the rest, because no zone takes a paste', () => {
        const { got, give } = editorIn('enabled')
        expect(give('paste', { files: [png, pdf] })).toBe(true)
        expect(got).toEqual({ editor: ['a.png'], zone: [] })
        expect(told()).toEqual([NOT_ADDED])
    })

    test('a paste of an image in an editor with no images gives a message', () => {
        const { give } = editorIn('no', { takesImages: false })
        expect(give('paste', { files: [png] })).toBe(true)
        expect(told()).toEqual(['a.png'])
    })

    test('a paste of a text with a picture of it keeps the text, and gives no message', async () => {
        const { got, give } = editorIn('no')
        give('paste', { files: [png], plain: 'two', html: '<p>two</p>' })
        expect(await last().editor.getText()).toContain('two')
        expect(got.editor).toEqual([])
        expect(told()).toEqual([])
    })

    // The editor makes nothing of such an address, but it takes the event
    test('a dragged image with its data as the address goes to the zone, or a message names it', () => {
        const given = { files: [png], html: '<img src="data:image/png;base64,AAAA">' }
        const inZone = editorIn('enabled', { takesImages: false })
        expect(inZone.give('drop', given)).toBe(true)
        expect(inZone.got.zone).toEqual(['a.png'])
        expect(told()).toEqual([])
        cleanup()
        expect(editorIn('no', { takesImages: false }).give('drop', given)).toBe(true)
        expect(told()).toEqual(['a.png'])
    })

    test.each([
        'file:///C:/clip/image001.png',
        'blob:https://one.example/1',
        'cid:1@one',
    ])('a paste of a text with the picture %s gives the text one time, and a message', async source => {
        const { got, give } = editorIn('no')
        const html = `<p>two</p><img src="${source}">`
        give('paste', { files: [png], plain: 'two', html })
        expect(await last().editor.getText()).toContain('two')
        expect(await last().editor.getHTML()).not.toContain('<img')
        // It is an image of the text
        expect(got.editor).toEqual([])
        const LOST = 'The pictures in the copied text cannot be added here.'
        expect(told()).toEqual([LOST])
        give('paste', { plain: 'two', html })
        expect(await last().editor.getHTML()).not.toContain('<img')
        expect(told()).toEqual([LOST, LOST])
    })

    // Only a paste and a drop remove a picture: to open a text must never change it
    test('an old text keeps each picture', async () => {
        const src = 'blob:https://one.example/1'
        render(h(Host, { initialContent: `<p>one</p><img src="${src}">` }))
        expect(await last().editor.getHTML()).toContain(src)
    })

    test('an image that the user moves in the text does not come as a file', async () => {
        const { got, give, view } = editorIn('no', {
            initialContent: '<p>one</p><img src="https://one.example/a.png">',
        })
        const { doc } = view.state
        const slice = doc.slice(doc.content.size - 1, doc.content.size)
        view.dragging = { slice, move: false }
        const html = '<img src="https://one.example/a.png" data-pm-slice="0 0 []">'
        give('drop', { files: [png], html })
        expect(got.editor).toEqual([])
        expect(told()).toEqual([])
        const images = (await last().editor.getHTML()).match(/<img/g)
        expect(images).toHaveLength(2)
    })

    // The page can miss the end of a drag
    test('files come also when the editor still has an old drag', async () => {
        const { got, give, view } = editorIn('enabled')
        view.dragging = { slice: view.state.doc.slice(1, 4), move: false }
        expect(give('drop', { files: [png, pdf] })).toBe(true)
        expect(got).toEqual({ editor: ['a.png'], zone: ['b.pdf'] })
        view.dragging = { slice: view.state.doc.slice(1, 4), move: false }
        give('drop', { files: [pdf] })
        expect(got.zone).toEqual(['b.pdf', 'b.pdf'])
        expect(await last().editor.getText()).toBe('one')
    })

    test('files on an editor that nobody can change go to the zone, or a message names them', () => {
        const inZone = editorIn('enabled', { editable: false })
        expect(inZone.give('drop', { files: [png, pdf] })).toBe(true)
        expect(inZone.got).toEqual({ editor: [], zone: ['a.png', 'b.pdf'] })
        cleanup()
        const alone = editorIn('no', { editable: false })
        expect(alone.give('drop', { files: [pdf] })).toBe(true)
        expect(alone.got.editor).toEqual([])
        expect(told()).toEqual([NOT_ADDED])
    })
})

// The Markdown writer of Tiptap damages this one
test('a read gives a code span with a backtick back', async () => {
    const markdown = 'a `` b`c `` d'
    render(h(Host, { initialContent: markdown, contentFormat: 'markdown' }))
    expect(await last().editor.getMarkdown?.()).toBe(markdown)
})

test.each([
    ['html', '<p>one</p>'],
    ['markdown', 'one'],
] as const)('a shared document has the text, and not the %s of the page', async (contentFormat, initialContent) => {
    const collab = { document: new Y.Doc(), field: 'note:1' }
    render(h(Host, { collab, initialContent, contentFormat }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('true')
    act(() => last().editor.setContent('<p>two</p>'))
    expect(await last().editor.getText()).toBe('')
    // The library corrects a first text itself, but only after it had it for a moment
    expect(liveEditor()?.options.content || null).toBeNull()

    cleanup()
    render(h(Host, { initialContent: '<p>one</p>' }))
    expect(liveEditor()?.view.dom.getAttribute('data-collab-ready')).toBe('false')
})
