// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DraftRow } from '@tinycld/core/client/internal/components/editor/DraftRow'
import { dropSurfaceDraft } from '@tinycld/core/client/lib/editor/warm'
import { log } from '@tinycld/core/client/lib/logger'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { Editor } from '@tiptap/core'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'
import * as Y from 'yjs'
import { h } from '../../../../../../../tests/element'
import {
    editorOf,
    eventually,
    loadEditor,
    newProbe,
    type Probe,
    page,
    ReplyBox,
    replaceText,
    type SurfaceProps,
    surface,
    typeAtEnd,
    UNREADABLE_MARKDOWN,
    UNWRITABLE,
} from '../editor-test-surface'
import { MAX_DRAFT_LENGTH } from './draft-storage'
import { createDraftStore } from './draft-store'

// The copy of an open edit on the device: when it is written, when it goes away, and what the next start shows.

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

// A web page has only the server of its own address, and the page of the test has none
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))
// The browser of the test has no clipboard
const copied = vi.hoisted(() => vi.fn(async (_text: string) => {}))
vi.mock('@tinycld/core/client/internal/lib/copy-text', () => ({ copyText: copied }))

let server: TestServer
let probe: Probe

beforeAll(loadEditor)
beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

beforeEach(async () => {
    localStorage.clear()
    setActiveServer(server.url)
    await signIn(OWNER)
    probe = newProbe()
    vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
    cleanup()
    await act(async () => {})
    dropSurfaceDraft('note:a')
    dropSurfaceDraft('reply:a')
    setActiveServer(null)
    vi.restoreAllMocks()
})

const signIn = (email: string) => currentSession()?.signIn(email, PASSWORD)

/** Each stored value that has a text of the user. */
const stored = () =>
    Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at) ?? '')
        .filter(key => key.startsWith('tinycld_draft '))
        .map(key => ({ key, text: JSON.parse(localStorage.getItem(key) ?? '{}').text }))
const storedTexts = () => stored().map(({ text }) => text)

const hidePage = () => act(() => void window.dispatchEvent(new Event('pagehide')))

/** The page stops with no cleanup, and starts again. The session of the user stays, as after a real reload. */
async function reload() {
    hidePage()
    const device = Object.entries({ ...localStorage })
    cleanup()
    await act(async () => {})
    act(() => setActiveServer(null))
    localStorage.clear()
    for (const [key, value] of device) localStorage.setItem(key, value)
    act(() => setActiveServer(server.url))
    probe = newProbe()
}

const note = (props: Partial<SurfaceProps> = {}) =>
    page(surface({ surfaceId: 'note:a', probe, value: 'one', ...props }))
const reply = (props: Partial<SurfaceProps> = {}) =>
    page(h(ReplyBox, { surfaceId: 'reply:a', probe, ...props }))

/** An open edit of a record with a text that is not saved. */
async function editNote(props: Partial<SurfaceProps> = {}, more = ' more') {
    const view = render(note(props))
    act(() => probe.handle?.edit())
    const editor = await editorOf('note:a', props.value ?? 'one')
    typeAtEnd(editor, more)
    return { ...view, editor }
}

const row = () => screen.queryByTestId('editor-draft')
const press = (testID: string) => act(async () => void fireEvent.click(screen.getByTestId(testID)))

describe('a record after a reload', () => {
    test('shows the saved text with a row, and Continue gives the text back', async () => {
        await editNote()
        expect(stored()).toHaveLength(0)
        await reload()
        expect(storedTexts()).toEqual(['one more'])

        const save = vi.fn(async () => {})
        render(note({ onCommit: save, accessibilityLabel: 'Description' }))
        expect(row()?.textContent).toContain('You have text that is not saved.')
        expect(probe.handle?.isEditing()).toBe(false)
        expect(screen.getByRole('button', { name: 'Discard: Description' })).toBeTruthy()
        await press('editor-draft-continue')
        await editorOf('note:a', 'one more')
        expect(row()).toBeNull()

        await act(async () => probe.handle?.submit())
        expect(save).toHaveBeenCalledExactlyOnceWith('one more')
        await eventually(() => expect(stored()).toHaveLength(0))
        expect(row()).toBeNull()
    })

    test('a second reload in the edit that goes on keeps the text', async () => {
        await editNote()
        await reload()
        const view = render(note())
        act(() => probe.handle?.edit())
        await editorOf('note:a', 'one more')
        await reload()
        view.unmount()
        render(note())
        expect(row()).not.toBeNull()
    })

    test('the text waits when the saved one is now too complex for the editor', async () => {
        await editNote()
        await reload()
        const save = vi.fn()
        const value = UNREADABLE_MARKDOWN
        const view = render(note({ value, onCommit: save, commitOnDisplace: true }))
        await press('editor-draft-continue')
        await editorOf('note:a', value)
        await eventually(() => expect(row()?.textContent).toContain('too complex to edit'))
        expect(screen.getByTestId('editor-draft-text').textContent).toBe('one more')
        await press('editor-draft-copy')
        expect(copied).toHaveBeenCalledExactlyOnceWith('one more')
        await act(async () => probe.handle?.submit())
        expect(row()?.textContent).toContain('This text changed')
        act(() => probe.handle?.edit())
        await editorOf('note:a', value)
        await act(async () => view.rerender(page()))
        expect(save).not.toHaveBeenCalled()
        expect(storedTexts()).toEqual(['one more'])

        const cancel = vi.fn()
        view.rerender(note({ value, onCommit: save, onCancel: cancel }))
        await press('editor-draft-continue')
        await eventually(() => expect(screen.queryByTestId('editor-draft-text')).not.toBeNull())
        await press('editor-draft-discard')
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
        expect(probe.handle?.isEditing()).toBe(false)
        expect(cancel).toHaveBeenCalledOnce()
        expect(save).not.toHaveBeenCalled()
    })

    test('the button to copy forgets the text of before', async () => {
        const blocked = (text: string) => page(h(DraftRow, { state: 'blocked', text, actions: [] }))
        const view = render(blocked('one'))
        await press('editor-draft-copy')
        const label = () => screen.getByTestId('editor-draft-copy').textContent
        await eventually(() => expect(label()).toBe('Copied'))
        view.rerender(blocked('two'))
        expect(label()).toBe('Copy')
    })

    test('Discard removes the text', async () => {
        await editNote()
        await reload()
        render(note())
        await press('editor-draft-discard')
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    test('who cannot edit gets no row', async () => {
        await editNote()
        await reload()
        render(note({ canEdit: false }))
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(1)
    })
})

describe('the copy goes away', () => {
    test('with the end of the save, and not with its start', async () => {
        const { promise, resolve } = Promise.withResolvers<void>()
        await editNote({ onCommit: () => promise })
        await act(async () => probe.handle?.submit())
        expect(storedTexts()).toEqual(['one more'])
        expect(row()).toBeNull()
        await act(async () => resolve())
        expect(stored()).toHaveLength(0)
    })

    test('not with a save that the server refuses', async () => {
        await editNote({ onCommit: () => Promise.reject(new Error('no')) })
        await act(async () => probe.handle?.submit())
        await eventually(() => expect(row()).not.toBeNull())
        expect(storedTexts()).toEqual(['one more'])
        await reload()
        render(note())
        expect(row()).not.toBeNull()
    })

    test('not with a reload while the save runs', async () => {
        await editNote({ onCommit: () => new Promise(() => {}) })
        await act(async () => probe.handle?.submit())
        await reload()
        render(note())
        expect(row()).not.toBeNull()
    })

    test('with Escape, and nothing puts it back later', async () => {
        await editNote()
        hidePage()
        expect(stored()).toHaveLength(1)
        await act(async () => probe.handle?.cancel())
        hidePage()
        expect(stored()).toHaveLength(0)
        expect(row()).toBeNull()
    })

    test('with the first text again', async () => {
        const { editor } = await editNote()
        hidePage()
        replaceText(editor, 'one')
        hidePage()
        expect(stored()).toHaveLength(0)
    })

    test('with a surface that went away for good, also from an open edit', async () => {
        const release = vi.fn()
        const box = { startOpen: true, onRelease: release, value: '' }
        const { rerender } = render(note(box))
        typeAtEnd(await editorOf('note:a', ''), 'half')
        hidePage()
        expect(stored()).toHaveLength(1)
        act(() => dropSurfaceDraft('note:a'))
        hidePage()
        await act(async () => rerender(page()))
        expect(stored()).toHaveLength(0)
        expect(release).not.toHaveBeenCalled()
    })
})

test('the open edit of a deleted record saves and stores nothing at its end', async () => {
    const save = vi.fn(() => Promise.reject(new Error('gone')))
    const { rerender } = await editNote({ onCommit: save, commitOnDisplace: true })
    act(() => dropSurfaceDraft('note:a'))
    await act(async () => rerender(page()))
    expect(save).not.toHaveBeenCalled()
    expect(stored()).toHaveLength(0)
})

test('a text that `onCommit` throws back is in the edit and on the device', async () => {
    await editNote({
        onCommit: () => {
            throw new Error('no')
        },
    })
    await act(async () => probe.handle?.submit())
    await editorOf('note:a', 'one more')
    await eventually(() => expect(storedTexts()).toEqual(['one more']))
})

describe('a record that changed in the meantime', () => {
    test('has another row, which stays in the edit, and the saved text can take the place', async () => {
        await editNote()
        await reload()
        const cancel = vi.fn()
        render(note({ value: 'two', onCancel: cancel }))
        expect(row()?.textContent).toContain('This text changed after you wrote yours.')
        await press('editor-draft-continue')
        await editorOf('note:a', 'one more')
        await eventually(() => expect(row()?.textContent).toContain('it replaces the new text'))
        await press('editor-draft-use-saved')
        expect(cancel).toHaveBeenCalledOnce()
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    test('to the text of the draft: no row, and no copy', async () => {
        await editNote()
        await reload()
        render(note({ value: 'one more' }))
        await eventually(() => expect(stored()).toHaveLength(0))
        expect(row()).toBeNull()
    })

    test('only to another spelling of the same text did not change', async () => {
        // The editor writes it as `*x*`
        render(note({ value: '_x_' }))
        act(() => probe.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'x'), ' more')
        await reload()
        render(note({ value: '*x*' }))
        expect(row()?.textContent).toContain('You have text that is not saved.')
    })
})

describe('a reply box', () => {
    test('shows its text again in the box, with no row', async () => {
        render(reply())
        typeAtEnd(await editorOf('reply:a', ''), 'half')
        await reload()
        expect(storedTexts()).toEqual(['half'])
        render(reply())
        const editor = await editorOf('reply:a', 'half')
        expect(row()).toBeNull()
        replaceText(editor, '')
        hidePage()
        expect(stored()).toHaveLength(0)
    })

    test('a message whose answer did not come is there again, and one that went out is not', async () => {
        render(reply({ onCommit: () => new Promise(() => {}) }))
        typeAtEnd(await editorOf('reply:a', ''), 'first')
        await act(async () => probe.handle?.submit())
        expect(storedTexts()).toEqual(['first'])
        await reload()

        render(reply({ onCommit: async () => {} }))
        await editorOf('reply:a', 'first')
        await eventually(() => expect(stored().map(({ key }) => key)).toHaveLength(1))
        await act(async () => probe.handle?.submit())
        await eventually(() => expect(stored()).toHaveLength(0))
        typeAtEnd(await editorOf('reply:a', ''), 'second')
        await reload()
        render(reply())
        await editorOf('reply:a', 'second')
    })

    /** A closed box after a reload in the middle of a send. `draft`: what the user typed after that message. */
    async function lostMessage(draft = '') {
        const never = () => new Promise(() => {})
        render(reply({ onCommit: never }))
        typeAtEnd(await editorOf('reply:a', ''), 'first')
        await act(async () => probe.handle?.submit())
        const empty = await editorOf('reply:a', '')
        if (draft !== '') typeAtEnd(empty, draft)
        await reload()
    }
    const closed = { startOpen: false, stayOpenOnCommit: false, onCommit: async () => {} }

    test('that is closed tells of a message that perhaps did not go out', async () => {
        await lostMessage()
        render(reply(closed))
        expect(row()?.textContent).toContain('perhaps not sent')
        await press('editor-draft-continue')
        await editorOf('reply:a', 'first')
        expect(row()).toBeNull()
        await act(async () => probe.handle?.submit())
        await eventually(() => expect(stored()).toHaveLength(0))
        expect(row()).toBeNull()
    })

    test('such a message that is too complex for the editor comes back as it was', async () => {
        createDraftStore().stash('reply:a', UNREADABLE_MARKDOWN)
        render(reply({ onCommit: () => new Promise(() => {}) }))
        await editorOf('reply:a', UNREADABLE_MARKDOWN)
        await act(async () => probe.handle?.submit())
        await editorOf('reply:a', '')
        await reload()
        render(reply(closed))
        await press('editor-draft-continue')
        const editor = await editorOf('reply:a', UNREADABLE_MARKDOWN)
        expect(editor.view.editable).toBe(false)

        // Its box has it as a draft now, and Discard still finds it
        await eventually(() => expect(screen.queryByTestId('editor-draft-copy')).not.toBeNull())
        await reload()
        render(reply())
        await editorOf('reply:a', UNREADABLE_MARKDOWN)
        await eventually(() => expect(screen.queryByTestId('editor-draft-copy')).not.toBeNull())
        await press('editor-draft-discard')
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
        act(() => probe.handle?.edit())
        await editorOf('reply:a', '')
    })

    test('drops such a message with Discard', async () => {
        await lostMessage()
        render(reply(closed))
        await press('editor-draft-discard')
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    test('with a newer text keeps that one, and gives the message back after its send', async () => {
        await lostMessage('second')
        const send = vi.fn(async () => {})
        render(reply({ onCommit: send }))
        await editorOf('reply:a', 'second')
        expect(row()?.textContent).toContain('comes back here after you send')
        expect(screen.queryByTestId('editor-draft-continue')).toBeNull()
        await act(async () => probe.handle?.submit())
        expect(send).toHaveBeenLastCalledWith('second')
        await editorOf('reply:a', 'first')
        expect(row()).toBeNull()
    })

    test('keeps a text that Markdown cannot hold, and no older one', async () => {
        render(reply())
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        hidePage()
        expect(storedTexts()).toEqual(['half'])
        act(() => void editor.commands.insertContentAt(5, UNWRITABLE))
        await reload()
        expect(storedTexts()).toEqual([null])
        render(reply(closed))
        expect(row()?.textContent).toContain('You have text that is not saved.')
        await press('editor-draft-continue')
        await editorOf('reply:a', `half${UNWRITABLE}`)
    })
})

describe('the user', () => {
    test('a sign-out removes the texts, and the open edit puts nothing back', async () => {
        await editNote()
        hidePage()
        expect(stored()).toHaveLength(1)
        await act(async () => void (await signIn(MEMBER)))
        hidePage()
        expect(stored()).toHaveLength(0)
        cleanup()
        probe = newProbe()
        render(note())
        expect(row()).toBeNull()

        await act(async () => void (await signIn(OWNER)))
        expect(row()).toBeNull()
        expect(JSON.stringify({ ...localStorage })).not.toContain('one more')
    })

    test('a new connection of the same person gives the text back', async () => {
        await editNote()
        await act(async () => {
            setActiveServer(null)
            setActiveServer(server.url)
        })
        await eventually(() => expect(row()).not.toBeNull())
        await press('editor-draft-continue')
        await editorOf('note:a', 'one more')
    })

    test('a sign-out with no editor on the page removes them too', async () => {
        await editNote()
        await reload()
        expect(stored()).toHaveLength(1)
        await act(async () => void (await currentSession()?.auth.signOut()))
        expect(stored()).toHaveLength(0)
    })
})

describe('two tabs', () => {
    const otherTab = (key: string, newValue: string | null) => {
        if (newValue === null) localStorage.removeItem(key)
        else localStorage.setItem(key, newValue)
        act(() => void window.dispatchEvent(new StorageEvent('storage', { key, newValue })))
    }

    test('a save in the other tab removes the row here', async () => {
        await editNote()
        await reload()
        render(note())
        expect(row()).not.toBeNull()
        const [{ key }] = stored()
        const value = localStorage.getItem(key)
        otherTab(key, null)
        expect(row()).toBeNull()
        otherTab(key, value)
        expect(row()).not.toBeNull()
    })

    test('a message that the other tab sends now is not in the box here', async () => {
        render(reply({ onCommit: () => new Promise(() => {}) }))
        typeAtEnd(await editorOf('reply:a', ''), 'hello')
        await act(async () => probe.handle?.submit())
        const [{ key }] = stored()
        const value = localStorage.getItem(key)
        act(() => dropSurfaceDraft('reply:a'))
        cleanup()
        probe = newProbe()

        render(reply())
        await editorOf('reply:a', '')
        otherTab(key, value)
        await act(async () => probe.handle?.edit())
        await editorOf('reply:a', '')
        expect(row()).toBeNull()
        expect(stored().map(entry => entry.key)).toEqual([key])
        otherTab(key, null)
        await editorOf('reply:a', '')
    })

    test('a message of the start goes away when the other tab hears that it went out', async () => {
        render(reply({ onCommit: () => new Promise(() => {}) }))
        typeAtEnd(await editorOf('reply:a', ''), 'hello')
        await act(async () => probe.handle?.submit())
        const [{ key }] = stored()
        await reload()
        render(reply({ startOpen: false }))
        expect(row()).not.toBeNull()
        otherTab(key, null)
        expect(row()).toBeNull()
    })

    test('an event that changes no text here renders nothing', async () => {
        await editNote()
        await reload()
        const [{ key }] = stored()
        const value = localStorage.getItem(key)
        const renderHeader = vi.fn(() => null)
        render(note({ renderHeader }))
        renderHeader.mockClear()
        otherTab(key, value)
        // A message of the other tab, which only that tab sends
        const sent = key.replace(' text - ', ' sent m1 ')
        otherTab(sent, value)
        otherTab(sent, null)
        expect(renderHeader).not.toHaveBeenCalled()
        otherTab(key, null)
        expect(renderHeader).toHaveBeenCalled()
    })

    test('an open edit keeps its text and stores it again at the next change', async () => {
        const { editor } = await editNote()
        hidePage()
        otherTab(stored()[0].key, null)
        expect(editor.getText()).toBe('one more')
        hidePage()
        expect(stored()).toHaveLength(0)
        typeAtEnd(editor, '!')
        hidePage()
        expect(storedTexts()).toEqual(['one more!'])
    })
})

test('a shared document has no copy', async () => {
    const collab = { document: new Y.Doc(), field: 'note:1' }
    render(note({ value: '', editorOptions: { collab } }))
    act(() => probe.handle?.edit())
    typeAtEnd(await editorOf('note:a', ''), 'half')
    hidePage()
    expect(stored()).toHaveLength(0)
})

test('a device that takes no text gives one line in the log, without the text', async () => {
    const warned = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const { editor } = await editNote()
    const device = localStorage
    onTestFinished(() => void vi.unstubAllGlobals())
    vi.stubGlobal('localStorage', {
        length: device.length,
        key: (at: number) => device.key(at),
        getItem: (key: string) => device.getItem(key),
        removeItem: (key: string) => device.removeItem(key),
        setItem: () => {
            throw new DOMException('one more', 'QuotaExceededError')
        },
    })
    hidePage()
    typeAtEnd(editor, '!')
    hidePage()
    expect(editor.getText()).toBe('one more!')
    const lines = warned.mock.calls.filter(call => JSON.stringify(call).includes('editor.draft'))
    expect(lines).toHaveLength(1)
    expect(JSON.stringify(lines)).not.toContain('one more')
    // There is room again: the same text goes to the device with no new change
    vi.unstubAllGlobals()
    hidePage()
    expect(storedTexts()).toEqual(['one more!'])
})

describe('a last text that the device does not take', () => {
    const OLDER = 'You have an older version of text that is not saved.'
    const LONG = 'x'.repeat(MAX_DRAFT_LENGTH)

    /** The device has `text`, and then the user adds more than it takes. */
    async function growTooLong(editor: Editor, text: string | null) {
        hidePage()
        expect(storedTexts()).toEqual([text])
        typeAtEnd(editor, LONG)
        hidePage()
        expect(storedTexts()).toEqual([text])
    }

    test('leaves the older one of a record, and the row says so', async () => {
        const { editor } = await editNote()
        await growTooLong(editor, 'one more')
        await reload()

        render(note())
        expect(row()?.textContent).toContain(OLDER)
        await press('editor-draft-continue')
        const again = await editorOf('note:a', 'one more')
        expect(row()).toBeNull()
        typeAtEnd(again, '!')
        await reload()
        render(note())
        expect(row()?.textContent).toContain('You have text that is not saved.')
        await press('editor-draft-discard')
        expect(stored()).toHaveLength(0)
    })

    test('and a shorter text after it is the last one again', async () => {
        const { editor } = await editNote()
        await growTooLong(editor, 'one more')
        replaceText(editor, 'short')
        await reload()
        render(note())
        expect(row()?.textContent).toContain('You have text that is not saved.')
        await press('editor-draft-continue')
        await editorOf('note:a', 'short')
    })

    test('leaves no copy when the server takes it', async () => {
        const { editor } = await editNote({ onCommit: async () => {} })
        await growTooLong(editor, 'one more')
        await act(async () => probe.handle?.submit())
        await eventually(() => expect(stored()).toHaveLength(0))
    })

    test('leaves the older one when `onCommit` throws the last one back', async () => {
        const { editor } = await editNote({
            onCommit: () => {
                throw new Error('no')
            },
        })
        await growTooLong(editor, 'one more')
        await act(async () => probe.handle?.submit())
        await act(async () => {})
        expect(editor.getText()).toBe(`one more${LONG}`)
        expect(storedTexts()).toEqual(['one more'])
    })

    test('changes the row here when another tab says so', async () => {
        await editNote()
        await reload()
        render(note())
        expect(row()?.textContent).toContain('You have text that is not saved.')
        const [{ key }] = stored()
        const entry = JSON.parse(localStorage.getItem(key) ?? '')
        const newValue = JSON.stringify({ ...entry, older: 1 })
        localStorage.setItem(key, newValue)
        act(() => void window.dispatchEvent(new StorageEvent('storage', { key, newValue })))
        expect(row()?.textContent).toContain(OLDER)
    })

    test('has the row also in a surface that is open from the start', async () => {
        const { editor } = await editNote()
        await growTooLong(editor, 'one more')
        await reload()
        const cancel = vi.fn()
        render(note({ startOpen: true, onCancel: cancel }))
        await editorOf('note:a', 'one more')
        await eventually(() => expect(row()?.textContent).toContain(OLDER))
        await press('editor-draft-discard')
        expect(cancel).toHaveBeenCalledOnce()
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    const markOf = (key: string): unknown => JSON.parse(localStorage.getItem(key) ?? '{}').older
    const marks = () => stored().map(({ key }) => markOf(key))

    describe('and the older one shows by itself', () => {
        async function olderNote(props: Partial<SurfaceProps>) {
            const { editor } = await editNote()
            await growTooLong(editor, 'one more')
            await reload()
            const view = render(note({ startOpen: true, ...props }))
            const shown = await editorOf('note:a', 'one more')
            await eventually(() => expect(row()?.textContent).toContain(OLDER))
            /** Another text takes the place of the surface, or the page of it closes. */
            const leave = () => act(async () => view.rerender(page()))
            return { ...view, editor: shown, leave }
        }

        test('a leave with no answer saves nothing and keeps the mark', async () => {
            const save = vi.fn(async () => {})
            const { rerender, leave } = await olderNote({ commitOnDisplace: true, onCommit: save })
            hidePage()
            await leave()
            expect(save).not.toHaveBeenCalled()
            expect(storedTexts()).toEqual(['one more'])
            expect(marks()).toEqual([1])

            rerender(note({ startOpen: true, commitOnDisplace: true, onCommit: save }))
            await editorOf('note:a', 'one more')
            await eventually(() => expect(row()?.textContent).toContain(OLDER))
        })

        test('a press on the edit button is no answer', async () => {
            const { editor } = await editNote()
            await growTooLong(editor, 'one more')
            await reload()
            const save = vi.fn(async () => {})
            const { rerender } = render(note({ commitOnDisplace: true, onCommit: save }))
            act(() => probe.handle?.edit())
            await editorOf('note:a', 'one more')
            expect(row()?.textContent).toContain(OLDER)
            await act(async () => rerender(page()))
            expect(save).not.toHaveBeenCalled()
            expect(marks()).toEqual([1])
        })

        test('a leave of a surface that saves nothing keeps the mark, also after Continue', async () => {
            const { rerender, leave } = await olderNote({})
            await leave()
            expect(marks()).toEqual([1])
            rerender(note({ startOpen: true }))
            await editorOf('note:a', 'one more')
            await press('editor-draft-continue')
            expect(row()).toBeNull()
            await leave()
            expect(marks()).toEqual([1])
            rerender(note())
            expect(row()?.textContent).toContain(OLDER)
        })

        // The new edit takes the text while the old one still has it
        test('it is not saved yet after a move to another parent', async () => {
            const save = vi.fn(async () => {})
            const cancel = vi.fn()
            const props = { startOpen: true, onCommit: save, onCancel: cancel }
            const { rerender } = await olderNote(props)
            const moved = surface({ surfaceId: 'note:a', probe, value: 'one', ...props })
            await act(async () => rerender(page(h('section', {}, moved))))
            await editorOf('note:a', 'one more')
            await eventually(() => expect(row()?.textContent).toContain(OLDER))
            await act(async () => probe.handle?.submit())
            expect(save).toHaveBeenCalledExactlyOnceWith('one more')
            expect(cancel).not.toHaveBeenCalled()
        })

        test('it comes back also when the owner fails at the end of the edit', async () => {
            const logged = vi.spyOn(log, 'error')
            const error = new Error('of the owner')
            const onCancel = () => {
                throw error
            }
            const props = { startOpen: true, commitOnDisplace: true, onCancel }
            const { rerender } = await olderNote(props)
            const other = newProbe()
            const first = surface({ surfaceId: 'note:a', probe, value: 'one', ...props })
            const second = surface({ surfaceId: 'note:b', probe: other, value: 'two' })
            await act(async () => rerender(page(first, second)))
            await editorOf('note:a', 'one more')
            await act(async () => other.handle?.edit())
            await editorOf('note:b', 'two')
            const place = { surfaceId: 'note:a' }
            await eventually(() =>
                expect(logged).toHaveBeenCalledWith('core.editor.lazy.leave', error, place)
            )
            await act(async () => probe.handle?.edit())
            await editorOf('note:a', 'one more')
            await eventually(() => expect(row()?.textContent).toContain(OLDER))
        })

        test('Continue makes it a usual edit, which a leave saves', async () => {
            const save = vi.fn(async () => {})
            const { leave } = await olderNote({ commitOnDisplace: true, onCommit: save })
            await press('editor-draft-continue')
            await leave()
            expect(save).toHaveBeenCalledExactlyOnceWith('one more')
            await eventually(() => expect(stored()).toHaveLength(0))
        })

        test('a typed change makes it a usual edit too', async () => {
            const save = vi.fn(async () => {})
            const props = { commitOnDisplace: true, onCommit: save }
            const { editor, leave } = await olderNote(props)
            typeAtEnd(editor, '!')
            await leave()
            expect(save).toHaveBeenCalledExactlyOnceWith('one more!')
            await eventually(() => expect(stored()).toHaveLength(0))
        })

        test('a text of a reply box that Markdown cannot hold keeps its mark', async () => {
            render(reply())
            const editor = await editorOf('reply:a', '')
            act(() => void editor.commands.insertContentAt(1, UNWRITABLE))
            await growTooLong(editor, null)
            // An end of the edit would keep the text in memory only, and the reload drops that
            await reload()
            const { rerender } = render(reply())
            await editorOf('reply:a', UNWRITABLE)
            expect(row()?.textContent).toContain(OLDER)
            hidePage()
            expect(marks()).toEqual([1])
            await act(async () => rerender(page()))
            expect(marks()).toEqual([1])
        })
    })

    test('of another tab has no row below the text of this tab', async () => {
        render(reply())
        typeAtEnd(await editorOf('reply:a', ''), 'mine')
        hidePage()
        const [{ key }] = stored()
        const mine = JSON.parse(localStorage.getItem(key) ?? '{}')
        const theirs = { ...mine, id: 'other', html: '<p>theirs</p>', text: 'theirs', older: 1 }
        const newValue = JSON.stringify(theirs)
        localStorage.setItem(key, newValue)
        act(() => void window.dispatchEvent(new StorageEvent('storage', { key, newValue })))
        await editorOf('reply:a', 'mine')
        expect(row()).toBeNull()
    })

    test('does not mark the text of another tab', async () => {
        render(reply())
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'mine')
        hidePage()
        const [{ key }] = stored()
        const mine = JSON.parse(localStorage.getItem(key) ?? '{}')
        localStorage.setItem(key, JSON.stringify({ ...mine, id: 'other', text: 'theirs' }))
        typeAtEnd(editor, LONG)
        hidePage()
        expect(storedTexts()).toEqual(['theirs'])
        expect(marks()).toEqual([0])
    })

    test('stays while a refused message is sent a second time', async () => {
        const answers = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
        const send = vi.fn()
        for (const { promise } of answers) send.mockReturnValueOnce(promise)
        render(reply({ onCommit: send }))
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        await growTooLong(editor, 'half')
        await act(async () => probe.handle?.submit())
        await act(async () => answers[0].reject(new Error('no')))
        await editorOf('reply:a', `half${LONG}`)
        expect(storedTexts()).toEqual(['half'])
        await act(async () => probe.handle?.submit())
        await editorOf('reply:a', '')
        expect(send).toHaveBeenCalledTimes(2)
        expect(storedTexts()).toEqual(['half'])
        await act(async () => answers[1].resolve())
        await eventually(() => expect(stored()).toHaveLength(0))
    })

    /** A reply box after a reload, whose device has only the older text. */
    async function lostReply() {
        render(reply())
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        await growTooLong(editor, 'half')
        // The page stops with no end of the edit: an end would give the text to `onRelease`
        const device = Object.entries({ ...localStorage })
        cleanup()
        await act(async () => {})
        localStorage.clear()
        for (const [key, value] of device) localStorage.setItem(key, value)
        await reload()
    }

    test('has the row in an open reply box, until the user goes on', async () => {
        await lostReply()
        render(reply())
        const editor = await editorOf('reply:a', 'half')
        expect(row()?.textContent).toContain(OLDER)
        await press('editor-draft-continue')
        expect(row()).toBeNull()
        expect(editor.getText()).toBe('half')
    })

    test('has no row in a reply box after the next copy', async () => {
        await lostReply()
        render(reply())
        const editor = await editorOf('reply:a', 'half')
        typeAtEnd(editor, '!')
        hidePage()
        expect(row()).toBeNull()
        await reload()
        render(reply())
        await editorOf('reply:a', 'half!')
        expect(row()).toBeNull()
    })

    test('has the row in a closed reply box, and Discard drops the text', async () => {
        await lostReply()
        const closed = { startOpen: false, stayOpenOnCommit: false }
        render(reply(closed))
        expect(row()?.textContent).toContain(OLDER)
        await press('editor-draft-discard')
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    test('drops the text of an open reply box with Discard', async () => {
        await lostReply()
        const cancel = vi.fn()
        render(reply({ onCancel: cancel }))
        await editorOf('reply:a', 'half')
        await press('editor-draft-discard')
        expect(cancel).toHaveBeenCalledOnce()
        expect(row()).toBeNull()
        expect(stored()).toHaveLength(0)
    })

    test('stays as the older one while the message is on its way, and goes away after it', async () => {
        const answer = Promise.withResolvers<void>()
        render(reply({ onCommit: () => answer.promise }))
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        await growTooLong(editor, 'half')
        await act(async () => probe.handle?.submit())
        await editorOf('reply:a', '')
        expect(storedTexts()).toEqual(['half'])
        await act(async () => answer.resolve())
        await eventually(() => expect(stored()).toHaveLength(0))
        expect(row()).toBeNull()
    })

    test('of a message that comes back at once is the draft of the box again', async () => {
        const device = localStorage
        onTestFinished(() => void vi.unstubAllGlobals())
        // There is no room for the message beside its draft
        vi.stubGlobal('localStorage', {
            get length() {
                return device.length
            },
            key: (at: number) => device.key(at),
            getItem: (key: string) => device.getItem(key),
            removeItem: (key: string) => device.removeItem(key),
            setItem: (key: string, value: string) => {
                if (key.includes(' sent ')) throw new DOMException('full', 'QuotaExceededError')
                device.setItem(key, value)
            },
        })
        const send = () => {
            throw new Error('no')
        }
        render(reply({ onCommit: send }))
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        await act(async () => probe.handle?.submit())
        await act(async () => {})
        expect(editor.getText()).toBe('half')
        expect(storedTexts()).toEqual(['half'])
    })

    test('is there with Markdown when the last one cannot be Markdown', async () => {
        render(reply())
        const editor = await editorOf('reply:a', '')
        typeAtEnd(editor, 'half')
        hidePage()
        act(() => void editor.commands.insertContentAt(5, UNWRITABLE))
        typeAtEnd(editor, LONG)
        hidePage()
        expect(storedTexts()).toEqual(['half'])
    })
})

test('Discard and "Use the saved text" give the focus to the edit button of the surface', async () => {
    const editButton = () => screen.getByRole('button', { name: 'Edit: Description' })
    await editNote()
    await reload()
    const { unmount } = render(note({ accessibilityLabel: 'Description' }))
    await press('editor-draft-discard')
    await eventually(() => expect(document.activeElement).toBe(editButton()))
    unmount()

    await editNote()
    await reload()
    render(note({ value: 'two', accessibilityLabel: 'Description' }))
    await press('editor-draft-continue')
    await editorOf('note:a', 'one more')
    await eventually(() => expect(row()).not.toBeNull())
    await press('editor-draft-use-saved')
    await eventually(() => expect(document.activeElement).toBe(editButton()))
})
