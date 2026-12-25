// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
    liveEditor,
    loadEditor,
    newProbe,
    page,
    ReplyBox,
    surface,
    UNREADABLE_MARKDOWN,
} from '@tinycld/core/client/internal/lib/editor/editor-test-surface'
import { focusInput } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { editorPages } from '@tinycld/core/client/internal/lib/editor/native-host/page-pool'
import { DOCUMENT_REPLACE } from '@tinycld/core/client/internal/lib/editor/rich/webview/messages'
import { startEditorPage } from '@tinycld/core/client/internal/lib/editor/rich/webview/page'
import { onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { dropSurfaceDraft } from '@tinycld/core/client/lib/editor/warm'
import { Platform } from 'react-native'
import {
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'
import { h } from '../../../../../../../tests/element'
import { deviceDrafts } from './device-drafts'
import type { DraftOwner } from './draft-storage'
import { createDraftStore } from './draft-store'
import { loadKeptTexts, refusedTextsOf, textsToShow } from './kept-texts'
import { useEditorNeeded } from './use-editor-needed'

// The rules of an edit with the editor of the native app. Its page answers later, and the user types in the meantime:
// no key press may be lost, or go to another record.

vi.mock('one', async () => {
    const { createElement } = await import('react')
    const PortalHost = () => createElement('i', { 'data-place': '' })
    return {
        One: { Storage: globalThis.localStorage, UI: { PortalHost } },
        router: { push: () => {}, replace: () => {} },
    }
})
vi.mock('@tinycld/core/client/internal/lib/editor/rich/use-rich-editor', async () => {
    const { useNativeRichEditor } = await import(
        '@tinycld/core/client/internal/lib/editor/rich/use-native-rich-editor'
    )
    return { useRichEditor: useNativeRichEditor }
})
/** With no server there is no user, and then the device stores nothing. */
const device = vi.hoisted(() => ({ owner: null as DraftOwner | null }))
vi.mock('./device-drafts', async importOriginal => ({
    ...(await importOriginal<typeof import('./device-drafts')>()),
    draftOwnerNow: () => device.owner,
}))

const DELAY = 10
let running: ReturnType<typeof startEditorPage> | null = null
let logged = vi.spyOn(console, 'error')
let stopBoots = () => {}

/** What `EditorPages.native.tsx` does: each new page of the pool starts. */
function bootNewPages() {
    let last = ''
    return editorPages.subscribe(() => {
        const pooled = editorPages.get().at(-1)
        const name = pooled ? `${pooled.source.key} ${pooled.boot}` : ''
        if (name === last) return
        last = name
        running?.destroy()
        running = null
        if (!pooled) return
        const { source, boot } = pooled
        const root = document.createElement('div')
        document.body.append(root)
        const says = (message: object) => {
            const data = JSON.stringify(message)
            setTimeout(() => {
                act(() => editorPages.receive(source.key, boot, 'about:blank', data))
            }, DELAY)
        }
        const own = startEditorPage({ root, post: says, onError: vi.fn() })
        running = own
        editorPages.attach(source.key, boot, {
            postMessage: data => setTimeout(() => own.receive(data), DELAY),
            requestFocus: () => {},
        })
        says({ type: 'editor-ready' })
    })
}

beforeAll(loadEditor)
beforeEach(() => {
    vi.useFakeTimers()
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    stopBoots = bootNewPages()
})
afterEach(async () => {
    cleanup()
    await pass(200)
    stopBoots()
    running?.destroy()
    running = null
    document.body.replaceChildren()
    vi.useRealTimers()
    logged.mockRestore()
    for (const id of ['note:a', 'note:b', 'reply:a']) dropSurfaceDraft(id)
})

/** React renders at the end of each `act`, and the page answers to what an effect sent. */
async function pass(ms: number) {
    for (let time = 0; time < ms; time++) await act(() => vi.advanceTimersByTimeAsync(1))
}

function type(text: string) {
    const editor = liveEditor()
    if (!editor) throw new Error('the page has no editor')
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)
}
const textNow = () => liveEditor()?.getText()

function crash() {
    const pooled = editorPages.get().at(-1)
    if (pooled) act(() => editorPages.lose(pooled.source.key, pooled.boot))
}

/** Two records of one list, each with its own saves. */
async function notes() {
    const a = { probe: newProbe(), onCommit: vi.fn() }
    const b = { probe: newProbe(), onCommit: vi.fn() }
    const common = { commitOnDisplace: true, onCancel: () => {} }
    const second = surface({ surfaceId: 'note:b', value: 'two', ...b, ...common })
    const { rerender } = render(
        page(surface({ surfaceId: 'note:a', value: 'one', ...a, ...common }), second)
    )
    await pass(100)
    act(() => a.probe.handle?.edit())
    await pass(200)
    expect(textNow()).toBe('one')
    return { a, b, removeFirst: () => rerender(page(second)) }
}

test('a text that is too complex for the editor is never saved, also after a stop of the page', async () => {
    const a = newProbe()
    const onCommit = vi.fn()
    const note = { surfaceId: 'note:a', value: UNREADABLE_MARKDOWN, commitOnDisplace: true }
    const { rerender } = render(page(surface({ ...note, probe: a, onCommit })))
    await pass(100)
    act(() => a.handle?.edit())
    await pass(200)
    expect(textNow()).toBe(UNREADABLE_MARKDOWN)
    crash()
    await pass(300)
    expect(textNow()).toBe(UNREADABLE_MARKDOWN)
    expect(liveEditor()?.isEditable).toBe(false)
    act(() => a.handle?.submit())
    await pass(200)
    expect(a.handle?.isEditing()).toBe(false)
    act(() => a.handle?.edit())
    await pass(200)
    rerender(page())
    await pass(200)
    expect(onCommit).not.toHaveBeenCalled()
})

describe('a change of the surface', () => {
    test('saves what the user typed until the last moment', async () => {
        const { a, b } = await notes()
        type(' more')
        act(() => b.probe.handle?.edit())
        await pass(200)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
        expect(textNow()).toBe('two')
        type('!')
        act(() => b.probe.handle?.submit())
        await pass(200)
        expect(b.onCommit.mock.calls).toEqual([['two!']])
    })

    test.each([0, 5, 15, 25, 40])('and back after %i ms loses no key press', async wait => {
        const { a, b } = await notes()
        // The save runs until the end of the test, so the record still has the old value
        a.onCommit.mockReturnValue(new Promise(() => {}))
        type(' x')
        act(() => b.probe.handle?.edit())
        await pass(wait)
        act(() => a.probe.handle?.edit())
        await pass(300)
        expect(textNow()).toBe('one x')
        type('y')
        act(() => a.probe.handle?.submit())
        await pass(200)
        expect(a.onCommit.mock.calls).toEqual([['one x'], ['one xy']])
        expect(b.onCommit).not.toHaveBeenCalled()
    })

    // Each key is in the text of one of the two records, also a key that the page gets while the editor changes
    const waits = [0, 5, 9, 10, 11, 15, 19, 20, 21, 25, 40]
    test.each(waits)('and back after %i ms keeps each key of the change', async wait => {
        const { a, b } = await notes()
        a.onCommit.mockReturnValue(new Promise(() => {}))
        type(' x')
        act(() => b.probe.handle?.edit())
        for (let time = 0; time <= wait; time++) {
            type(`there${time}.`)
            await pass(1)
        }
        act(() => a.probe.handle?.edit())
        type('last.')
        for (let time = 0; time < 40; time++) {
            type(`back${time}.`)
            await pass(1)
        }
        await pass(300)
        act(() => a.probe.handle?.submit())
        await pass(200)
        const texts = [...a.onCommit.mock.calls, ...b.onCommit.mock.calls].flat().join('\n')
        for (let time = 0; time <= wait; time++) expect(texts).toContain(`there${time}.`)
        expect(texts).toContain('last.')
        for (let time = 0; time < 40; time++) expect(texts).toContain(`back${time}.`)
        expect(b.onCommit.mock.calls.length).toBeLessThanOrEqual(1)
    })

    test('a key in the next surface before the app knows that its editor is there', async () => {
        const { a, b } = await notes()
        act(() => b.probe.handle?.edit())
        while (textNow() !== 'two') await pass(1)
        type('!')
        expect(b.probe.handle?.isEditing()).toBe(false)
        act(() => a.probe.handle?.edit())
        await pass(300)
        expect(b.onCommit.mock.calls).toEqual([['two!']])
        expect(textNow()).toBe('one')
    })

    test('with no change writes nothing', async () => {
        const { a, b } = await notes()
        act(() => b.probe.handle?.edit())
        await pass(200)
        expect(a.onCommit).not.toHaveBeenCalled()
    })
})

/** A reply box that sent a text that is too complex for the editor. The server did not answer yet. */
async function sendUnreadable() {
    const probe = newProbe()
    const { promise, reject } = Promise.withResolvers<void>()
    const onCommit = vi.fn<(text: string) => Promise<void>>()
    onCommit.mockReturnValueOnce(promise).mockResolvedValue()
    createDraftStore().stash('reply:a', UNREADABLE_MARKDOWN)
    const { rerender } = render(page(h(ReplyBox, { surfaceId: 'reply:a', probe, onCommit })))
    await pass(300)
    act(() => probe.handle?.submit())
    await pass(200)
    expect(textNow()).toBe('')
    const submit = async () => {
        act(() => probe.handle?.submit())
        await pass(200)
    }
    return { onCommit, submit, rerender, refuse: () => act(() => reject(new Error('no'))) }
}

test('a refused message that is too complex for the editor comes back as it was', async () => {
    const { onCommit, submit, refuse } = await sendUnreadable()
    refuse()
    await pass(200)
    expect(textNow()).toBe(UNREADABLE_MARKDOWN)
    expect(liveEditor()?.view.editable).toBe(false)
    crash()
    await pass(300)
    expect(textNow()).toBe(UNREADABLE_MARKDOWN)
    await submit()
    expect(onCommit.mock.calls).toEqual(Array(2).fill([UNREADABLE_MARKDOWN.trim()]))
    expect(textNow()).toBe('')
})

// The app asks if the box is empty, and then sends the text to the page
const comebacks = [5, 15, 21, 25, 29, 31, 35]
test.each(comebacks)('such a message takes no key press of %i ms after the refusal', async wait => {
    const { onCommit, submit, refuse } = await sendUnreadable()
    refuse()
    await pass(wait)
    const isBack = textNow() === UNREADABLE_MARKDOWN
    if (!isBack) type('typed')
    await pass(200)
    if (!isBack) {
        expect(textNow()).toBe('typed')
        await submit()
        expect(onCommit).toHaveBeenLastCalledWith('typed')
    }
    expect(textNow()).toBe(UNREADABLE_MARKDOWN)
})

/** From now on the device stores the drafts of the test. */
function signIn(): DraftOwner {
    const owner = { url: 'https://a.example', userId: 'u1' }
    device.owner = owner
    onTestFinished(() => {
        device.owner = null
        localStorage.clear()
    })
    deviceDrafts.setUser(owner.url, owner.userId)
    return owner
}

test('such a message that does not come back yet still knows its older copy on a full device', async () => {
    signIn()
    const write = deviceDrafts.write
    vi.spyOn(deviceDrafts, 'write').mockImplementation(
        (owner, draft) => draft.kind !== 'sent' && write(owner, draft)
    )
    onTestFinished(() => void vi.mocked(deviceDrafts.write).mockRestore())
    const { refuse } = await sendUnreadable()
    const copies = () => refusedTextsOf('reply:a').map(({ olderCopies }) => olderCopies.length)
    refuse()
    await pass(1)
    const [before] = copies()
    expect(before).toBeGreaterThan(0)
    await pass(24)
    type('typed')
    await pass(200)
    expect(textNow()).toBe('typed')
    expect(copies()).toEqual([before])
})

const ends = ['stops', 'hangs'] as const
const lateDrafts = ends.flatMap(end =>
    [0, 5, 15].flatMap(wait => ['', ' typed'].map(typed => [end, wait, typed] as const))
)
test.each(
    lateDrafts
)('a draft of a record stays when the page %s before the editor has it, %i ms after a change of the surface, with %j', async (end, wait, typed) => {
    const owner = signIn()
    const began = { value: 'one', written: null }
    const place = { kind: 'text', surfaceId: 'note:a', id: 'x' } as const
    const html = '<p>one more</p>'
    const text = 'one more'
    deviceDrafts.write(owner, { ...place, html, text, began, at: Date.now(), isOlder: false })
    loadKeptTexts('note:a')
    const kept = () => textsToShow('note:a', 'one').map(one => one.text)
    const stored = () => deviceDrafts.list(owner).map(one => one.text)
    const onCommit = vi.fn()
    const other = newProbe()
    const note = { surfaceId: 'note:a', value: 'one', commitOnDisplace: true, onCommit }
    render(
        page(
            surface({ ...note, probe: newProbe() }),
            surface({ surfaceId: 'note:b', value: 'two', probe: other })
        )
    )
    await pass(100)
    act(() => void fireEvent.click(screen.getByTestId('editor-draft-continue')))
    while (!running) await pass(1)
    // The edit has the draft, and the page never gets it
    let isLost = (data: string) => data.includes('"replace"')
    const own = running
    const receive = own.receive
    vi.spyOn(own, 'receive').mockImplementation(data => {
        if (!isLost(String(data))) receive(data)
    })
    while (kept().length > 0) await pass(1)
    expect(stored()).toEqual([text])
    if (typed !== '') type(typed)
    await pass(300)
    isLost = () => end === 'hangs'
    act(() => other.handle?.edit())
    await pass(wait)
    if (end === 'stops') crash()
    await pass(4000)
    expect(onCommit.mock.calls).toEqual(typed === '' ? [] : [[`one${typed}`]])
    expect(kept()).toEqual([text])
    expect(stored()).toEqual([text])
})

/** A box can keep its text itself, or save it as a record does. */
const boxes = [
    ['with a draft', {}],
    ['with no `onRelease`', { onRelease: undefined }],
    ['with `commitOnDisplace`', { onRelease: undefined, commitOnDisplace: true }],
] as const
const leaves = [21, 25, 29, 31, 35, 39, 41]
const cases = boxes.flatMap(([name, more]) => leaves.map(wait => [name, wait, more] as const))
test.each(
    cases
)('such a message in a box %s stays when another surface takes the editor %i ms after the refusal', async (_name, wait, more) => {
    const owner = signIn()
    const reply = newProbe()
    const other = newProbe()
    const { promise, reject } = Promise.withResolvers<void>()
    const onCommit = vi.fn<(text: string) => Promise<void>>()
    onCommit.mockReturnValueOnce(promise).mockResolvedValue()
    createDraftStore().stash('reply:a', UNREADABLE_MARKDOWN)
    const both = (props: object) =>
        page(
            h(ReplyBox, { key: 'reply', surfaceId: 'reply:a', probe: reply, onCommit, ...props }),
            surface({ surfaceId: 'note:b', value: 'two', probe: other })
        )
    const { rerender } = render(both({}))
    await pass(300)
    act(() => reply.handle?.submit())
    await pass(200)
    rerender(both(more))
    await pass(100)
    act(() => reject(new Error('no')))
    // The app sends the message to the page after 20 ms, and it is there 10 ms later
    await pass(20)
    type('typed')
    await pass(wait - 20)
    act(() => other.handle?.edit())
    await pass(300)
    expect(textNow()).toBe('two')
    expect(refusedTextsOf('reply:a').map(({ text }) => text)).toEqual([UNREADABLE_MARKDOWN])
    const sent = deviceDrafts.list(owner).filter(({ kind }) => kind === 'sent')
    expect(sent.map(({ text }) => text)).toEqual([UNREADABLE_MARKDOWN])
})

test('a key press before the kept text comes back is behind it', async () => {
    const a = newProbe()
    const failed = vi.fn(async () => {
        throw new Error('refused')
    })
    render(page(surface({ surfaceId: 'note:a', value: 'one', probe: a, onCommit: failed })))
    await pass(100)
    act(() => a.handle?.edit())
    await pass(200)
    type(' kept')
    act(() => a.handle?.submit())
    await pass(200)
    expect(failed).toHaveBeenCalledWith('one kept')

    act(() => a.handle?.edit())
    // The editor is there with the value, and the kept text is on its way
    while (textNow() !== 'one') await pass(1)
    type(' typed')
    await pass(200)
    expect(textNow()).toBe('one kept typed')
})

test('a key press after a message was sent is in the next message', async () => {
    const reply = newProbe()
    const onCommit = vi.fn()
    render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit })))
    await pass(300)
    type('first')
    act(() => reply.handle?.submit())
    await pass(DELAY + 1)
    type('second')
    await pass(200)
    expect(onCommit.mock.calls).toEqual([['first']])
    expect(textNow()).toBe('second')
    act(() => reply.handle?.submit())
    await pass(200)
    expect(onCommit.mock.calls).toEqual([['first'], ['second']])
})

/** True when each view around the place of the editor is in the drawing. */
function isPlaceDrawn(): boolean {
    const place = document.querySelector('[data-place]')
    if (!place) throw new Error('the editor has no place')
    for (let node: Element | null = place; node; node = node.parentElement) {
        if (getComputedStyle(node).display === 'none') return false
    }
    return true
}

function Section() {
    useEditorNeeded()
    return null
}

// A web view that Android draws can take the focus, also outside the screen
test.each([
    ['android', false],
    ['ios', true],
] as const)('on %s, the editor that waits is in the drawing after its start: %s', async (os, isDrawn) => {
    const webOS = Platform.OS
    onTestFinished(() => {
        Platform.OS = webOS
    })
    Platform.OS = os
    render(page(h(Section, { key: 'section' })))
    await pass(1)
    // The page does not start with no size
    expect(isPlaceDrawn()).toBe(true)
    await pass(300)
    expect(isPlaceDrawn()).toBe(isDrawn)
})

describe('a page that stops', () => {
    test('comes back with the text, and the edit goes on', async () => {
        const { a } = await notes()
        type(' more')
        await pass(300)
        crash()
        expect(a.probe.handle?.isEditing()).toBe(false)
        await pass(300)
        expect(a.probe.handle?.isEditing()).toBe(true)
        expect(textNow()).toBe('one more')
        act(() => a.probe.handle?.submit())
        await pass(200)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
    })

    test('during a save: the app saves the last text that it got', async () => {
        const { a } = await notes()
        type(' more')
        await pass(300)
        act(() => a.probe.handle?.submit())
        crash()
        await pass(300)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
        expect(textNow()).toBe('')
    })

    test('and then a submit: the text is saved, and the edit ends', async () => {
        const { a } = await notes()
        type(' more')
        await pass(300)
        crash()
        act(() => a.probe.handle?.submit())
        await pass(300)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
        expect(a.probe.handle?.isEditing()).toBe(false)
    })

    test('and then another surface: the text is saved', async () => {
        const { a, b } = await notes()
        type(' more')
        await pass(300)
        crash()
        act(() => b.probe.handle?.edit())
        await pass(300)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
        expect(textNow()).toBe('two')
        expect(logged).not.toHaveBeenCalled()
    })

    test('and then the surface goes away: the text is saved', async () => {
        const { a, removeFirst } = await notes()
        type(' more')
        await pass(300)
        crash()
        removeFirst()
        await pass(300)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
    })

    test('and the app hears of it only after the surface left', async () => {
        const { a, b } = await notes()
        type(' more')
        await pass(300)
        running?.destroy()
        running = null
        act(() => b.probe.handle?.edit())
        crash()
        await pass(300)
        expect(a.onCommit.mock.calls).toEqual([['one more']])
        expect(textNow()).toBe('two')
    })

    test('with no change writes nothing, and says nothing', async () => {
        const { a, b } = await notes()
        crash()
        act(() => b.probe.handle?.edit())
        crash()
        act(() => a.probe.handle?.edit())
        await pass(300)
        expect(textNow()).toBe('one')
        expect(a.onCommit).not.toHaveBeenCalled()
        expect(b.onCommit).not.toHaveBeenCalled()
        expect(logged).not.toHaveBeenCalled()
    })

    test('an open box with no focus does not want the hidden input of Android', async () => {
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: newProbe() })))
        await pass(300)
        act(() => liveEditor()?.commands.focus())
        await pass(300)
        expect(focusInput.isWanted()).toBe(true)
        act(() => liveEditor()?.commands.blur())
        await pass(1000)
        expect(focusInput.isWanted()).toBe(false)
    })

    // The web view moves, and the page loses the focus and gets it back in one step
    test('the hidden input goes with the focus, also after a focus that changed nothing in the page', async () => {
        const { a } = await notes()
        act(() => a.probe.handle?.edit())
        await pass(100)
        expect(focusInput.isWanted()).toBe(true)
        focusInput.noteFocus(true)
        window.dispatchEvent(new Event('blur'))
        act(() => a.probe.handle?.edit())
        focusInput.noteFocus(false)
        await pass(100)
        expect(focusInput.isWanted()).toBe(true)
        act(() => liveEditor()?.commands.blur())
        await pass(100)
        expect(focusInput.isWanted()).toBe(false)
    })

    test('a press wants the hidden input of Android in its own call, with no gap until the page has the focus', async () => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one' })))
        await pass(100)
        act(() => {
            note.handle?.edit()
            // Before a render: the page has no editor for this text yet
            expect(focusInput.isWanted()).toBe(true)
        })
        const heard = vi.fn()
        const stop = focusInput.subscribe(() => heard(focusInput.isWanted()))
        await pass(300)
        expect(textNow()).toBe('one')
        expect(heard).not.toHaveBeenCalled()
        stop()
        act(() => liveEditor()?.commands.blur())
        await pass(100)
        expect(focusInput.isWanted()).toBe(false)
    })

    /** A press on a text whose page starts only with `load`, and then says nothing more. */
    function pressWithSilentPage(contentFormat: 'markdown' | 'html' = 'markdown') {
        const heard = vi.fn()
        onTestFinished(onErrorNotice(heard))
        stopBoots()
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one', contentFormat })))
        act(() => note.handle?.edit())
        const load = () => {
            const pooled = editorPages.get().at(-1)
            if (!pooled) throw new Error('no page')
            const { source, boot } = pooled
            editorPages.attach(source.key, boot, { postMessage: () => {}, requestFocus: () => {} })
            const data = JSON.stringify({ type: 'editor-ready' })
            act(() => editorPages.receive(source.key, boot, 'about:blank', data))
        }
        return { note, heard, load }
    }

    test('a page that does not load in 10 s ends the need of a press, and the user hears of it', async () => {
        const { heard } = pressWithSilentPage()
        await pass(9500)
        expect(focusInput.isWanted()).toBe(true)
        expect(heard).not.toHaveBeenCalled()
        await pass(1000)
        expect(focusInput.isWanted()).toBe(false)
        expect(heard).toHaveBeenCalledOnce()
    })

    // To read a long Markdown takes a phone more than 3 s
    test.each([
        ['html', 3000],
        ['markdown', 20_000],
    ] as const)('a page that loads late with a text in %s has %i ms from then', async (format, time) => {
        const { heard, load } = pressWithSilentPage(format)
        await pass(8000)
        load()
        await pass(time - 200)
        expect(focusInput.isWanted()).toBe(true)
        expect(heard).not.toHaveBeenCalled()
        await pass(400)
        expect(focusInput.isWanted()).toBe(false)
        expect(heard).toHaveBeenCalledOnce()
    })

    test('a page that stops during the wait gives a message only the second time', async () => {
        const { heard, load } = pressWithSilentPage()
        await pass(100)
        load()
        await pass(100)
        crash()
        await pass(5000)
        expect(focusInput.isWanted()).toBe(true)
        expect(heard).not.toHaveBeenCalled()
        load()
        await pass(100)
        crash()
        await pass(10)
        expect(focusInput.isWanted()).toBe(false)
        expect(heard).toHaveBeenCalledOnce()
    })

    test('a press that ended before gives no message: with a cancel, or in the background', async () => {
        const first = pressWithSilentPage()
        await pass(1000)
        act(() => first.note.handle?.cancel())
        await pass(11000)
        expect(first.heard).not.toHaveBeenCalled()
        cleanup()
        const second = pressWithSilentPage()
        await pass(1000)
        focusInput.endPresses()
        await pass(11000)
        expect(second.heard).not.toHaveBeenCalled()
    })

    test.each([
        ['takes no focus from another input', {}, 0],
        ['takes the focus when no input has it', null, 1],
    ])('a page that comes after the press ended %s', async (_, other, count) => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one' })))
        onTestFinished(focusInput.lookAtOthers(() => other))
        act(() => note.handle?.edit())
        focusInput.endPresses()
        const focus = spyOnFocus()
        await pass(300)
        expect(note.handle?.isEditing()).toBe(true)
        expect(focus.mock.calls.length > 0).toBe(count > 0)
    })

    function spyOnFocus() {
        const focus = vi.spyOn(editorPages, 'focus')
        onTestFinished(() => focus.mockRestore())
        return focus
    }

    test('a page that comes during the press takes the focus from the input of before the press', async () => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one' })))
        const before = {}
        onTestFinished(focusInput.lookAtOthers(() => before))
        const focus = spyOnFocus()
        act(() => note.handle?.edit())
        await pass(300)
        expect(focus).toHaveBeenCalled()
    })

    // iOS has no hidden input that says so
    test.each([
        ['no input', null],
        ['another one', {}],
    ])('a page takes no focus from an input that the user went to after the press, from %s', async (_, before) => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one' })))
        let other: object | null = before
        onTestFinished(focusInput.lookAtOthers(() => other))
        const focus = spyOnFocus()
        act(() => note.handle?.edit())
        other = {}
        await pass(300)
        expect(note.handle?.isEditing()).toBe(true)
        expect(focus).not.toHaveBeenCalled()
    })

    test('a page that does not come gives no message to a user who went to another input', async () => {
        let other: object | null = null
        onTestFinished(focusInput.lookAtOthers(() => other))
        const { heard } = pressWithSilentPage()
        await pass(100)
        other = {}
        await pass(11000)
        expect(focusInput.isWanted()).toBe(false)
        expect(heard).not.toHaveBeenCalled()
    })

    /** The page says that its text has the focus. */
    const focusText = () => liveEditor()?.view.dom.dispatchEvent(new FocusEvent('focus'))

    /** The page gets a kept text only after 150 ms, as on a slow device. */
    function slowKeptTexts() {
        const own = running
        if (!own) throw new Error('no page')
        const { receive } = own
        vi.spyOn(own, 'receive').mockImplementation(data => {
            if (String(data).includes(`"${DOCUMENT_REPLACE}"`)) setTimeout(() => receive(data), 150)
            else receive(data)
        })
    }

    test.each([
        ['takes no focus from an input that the user went to', {}, 1],
        ['puts the caret behind it when no input has the focus', null, 2],
    ])('a kept text that comes later %s', async (_, next, count) => {
        const note = newProbe()
        const failed = vi.fn(async () => {
            throw new Error('refused')
        })
        render(page(surface({ surfaceId: 'note:a', value: 'one', probe: note, onCommit: failed })))
        await pass(100)
        act(() => note.handle?.edit())
        await pass(200)
        type(' kept')
        act(() => note.handle?.submit())
        await pass(200)
        let other: object | null = null
        onTestFinished(focusInput.lookAtOthers(() => other))
        const focus = spyOnFocus()
        slowKeptTexts()
        act(() => note.handle?.edit())
        while (focus.mock.calls.length === 0) await pass(1)
        focusText()
        await pass(30)
        expect(textNow()).toBe('one')
        other = next
        await pass(400)
        expect(textNow()).toBe('one kept')
        expect(focus).toHaveBeenCalledTimes(count)
    })

    test('a cancel before the page is ready ends the need for the hidden input', async () => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: 'one' })))
        act(() => note.handle?.edit())
        expect(focusInput.isWanted()).toBe(true)
        act(() => note.handle?.cancel())
        expect(focusInput.isWanted()).toBe(false)
    })

    test('a surface that goes away before the page is ready ends the need for the hidden input', async () => {
        const note = newProbe()
        const { rerender } = render(
            page(surface({ surfaceId: 'note:a', probe: note, value: 'one' }))
        )
        act(() => note.handle?.edit())
        expect(focusInput.isWanted()).toBe(true)
        act(() => rerender(page()))
        expect(focusInput.isWanted()).toBe(false)
    })

    test('a box that opens by itself does not want the hidden input before its page is ready', () => {
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: newProbe() })))
        expect(focusInput.isWanted()).toBe(false)
    })

    test('a press on another text keeps the hidden input of Android until its page has the focus', async () => {
        const { a, b } = await notes()
        act(() => liveEditor()?.commands.focus())
        await pass(100)
        expect(focusInput.isWanted()).toBe(true)
        const heard = vi.fn()
        const stop = focusInput.subscribe(() => heard(focusInput.isWanted()))
        act(() => b.probe.handle?.edit())
        await pass(1000)
        stop()
        expect(textNow()).toBe('two')
        expect(heard).not.toHaveBeenCalled()
        act(() => b.probe.handle?.submit())
        await pass(300)
        expect(focusInput.isWanted()).toBe(false)
        expect(a.onCommit).not.toHaveBeenCalled()
    })

    // Nobody can edit it, so its page never says that it has the focus
    test('a press on a text that is too complex for the editor does not keep the hidden input of Android', async () => {
        const note = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: note, value: UNREADABLE_MARKDOWN })))
        act(() => note.handle?.edit())
        expect(focusInput.isWanted()).toBe(true)
        await pass(300)
        expect(textNow()).toBe(UNREADABLE_MARKDOWN)
        expect(focusInput.isWanted()).toBe(false)
        act(() => note.handle?.edit())
        await pass(300)
        expect(focusInput.isWanted()).toBe(false)
    })

    test('a press on such a message does not keep it either, and the empty box after it takes the focus', async () => {
        const { refuse, rerender } = await sendUnreadable()
        rerender(page())
        await pass(200)
        refuse()
        await pass(200)
        const probe = newProbe()
        rerender(page(h(ReplyBox, { surfaceId: 'reply:a', probe })))
        act(() => probe.handle?.edit())
        expect(focusInput.isWanted()).toBe(true)
        await pass(300)
        expect(textNow()).toBe(UNREADABLE_MARKDOWN)
        expect(focusInput.isWanted()).toBe(false)
        act(() => probe.handle?.edit())
        await pass(300)
        expect(focusInput.isWanted()).toBe(false)

        act(() => probe.handle?.submit())
        await pass(300)
        expect(textNow()).toBe('')
        expect(focusInput.isWanted()).toBe(false)
        act(() => probe.handle?.edit())
        await pass(300)
        expect(liveEditor()?.isFocused).toBe(true)
        expect(focusInput.isWanted()).toBe(true)
    })

    test('after a message was sent: the message does not come back into the box', async () => {
        const reply = newProbe()
        const onCommit = vi.fn()
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit })))
        await pass(300)
        type('first')
        await pass(300)
        crash()
        act(() => reply.handle?.submit())
        await pass(300)
        expect(onCommit.mock.calls).toEqual([['first']])
        expect(textNow()).toBe('')
    })
})
