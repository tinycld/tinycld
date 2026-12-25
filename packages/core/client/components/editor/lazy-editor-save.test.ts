// @vitest-environment happy-dom
import type { Transaction } from '@tanstack/db'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
    editorOf,
    eventually,
    loadEditor,
    newProbe,
    page,
    ReplyBox,
    replaceText,
    surface,
    TestSurface,
    typeAtEnd,
    UNREADABLE_MARKDOWN,
} from '@tinycld/core/client/internal/lib/editor/editor-test-surface'
import { createDraftStore } from '@tinycld/core/client/internal/lib/editor/warm/draft-store'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { dropSurfaceDraft } from '@tinycld/core/client/lib/editor/warm'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { afterEach, beforeAll, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import type { LazyEditorProps } from './LazyEditor'

// Which text is saved, and which one the next edit shows. `lazy-editor.test.ts` has the change of the surface.

beforeAll(loadEditor)

let notices: ErrorNotice[] = []
let stopNotices = () => {}
let logged = vi.spyOn(console, 'error')

beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
    cleanup()
    // A surface that goes away keeps its text a moment later
    await act(async () => {})
    stopNotices()
    logged.mockRestore()
    for (const id of ['note:a', 'reply:a']) dropSurfaceDraft(id)
})

/** A save that the test ends itself. */
function openSave() {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    return { promise, resolve, reject }
}

// The layout for a phone and the one for a wide window have other parents, so React mounts the surface again
describe('a new mount of the same surface in one step', () => {
    test('a reply keeps its text, and an unchanged one deletes no draft', async () => {
        const box = (key: string) =>
            page(h(ReplyBox, { key, surfaceId: 'reply:a', probe: newProbe() }))
        const { rerender } = render(box('wide'))
        typeAtEnd(await editorOf('reply:a', ''), 'half')
        await act(async () => rerender(box('phone')))
        await editorOf('reply:a', 'half')
        await act(async () => rerender(page()))
        await act(async () => rerender(box('wide')))
        await editorOf('reply:a', 'half')
    })

    test('a record shows the text that it saves, and saves it one time', async () => {
        const save = vi.fn()
        const box = (key: string) =>
            page(
                h(TestSurface, {
                    key,
                    surfaceId: 'note:a',
                    probe: newProbe(),
                    value: 'one',
                    startOpen: true,
                    commitOnDisplace: true,
                    onCommit: save,
                })
            )
        const { rerender } = render(box('wide'))
        typeAtEnd(await editorOf('note:a', 'one'), ' more')
        await act(async () => rerender(box('phone')))
        expect(save).toHaveBeenCalledExactlyOnceWith('one more')
        const editor = await editorOf('note:a', 'one more')

        await act(async () => rerender(box('wide')))
        expect(save).toHaveBeenCalledOnce()
        typeAtEnd(await editorOf('note:a', 'one more'), ' again')
        expect(editor.isDestroyed).toBe(true)
        await act(async () => rerender(page()))
        expect(save).toHaveBeenLastCalledWith('one more again')
    })
})

describe('a text with no change', () => {
    // The editor writes it as `*x*`
    const RAW = '_x_'

    test('of a box that never had one is no draft', async () => {
        const release = vi.fn()
        const box = surface({
            surfaceId: 'reply:a',
            probe: newProbe(),
            value: RAW,
            startOpen: true,
            onRelease: release,
        })
        const { rerender } = render(page(box))
        await editorOf('reply:a', 'x')
        await act(async () => rerender(page()))
        expect(release).not.toHaveBeenCalled()
    })

    test('never replaces a newer record', async () => {
        const a = newProbe()
        const save = vi.fn()
        const cancel = vi.fn()
        const note = (value: string, onCancel?: () => void) =>
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value,
                    commitOnDisplace: true,
                    onCommit: save,
                    onCancel,
                })
            )
        const { rerender } = render(note(RAW))
        act(() => a.handle?.edit())
        await editorOf('note:a', 'x')
        await act(async () => rerender(note('newer')))
        await act(async () => a.handle?.submit())
        expect(a.handle?.isEditing()).toBe(false)

        await act(async () => rerender(note(RAW, cancel)))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'x')
        await act(async () => rerender(note('newer', cancel)))
        await act(async () => a.handle?.submit())
        expect(cancel).toHaveBeenCalledOnce()

        await act(async () => rerender(note(RAW)))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'x')
        await act(async () => rerender(page()))
        expect(save).not.toHaveBeenCalled()
    })

    test('is not saved, also when nobody wants to hear of it', async () => {
        const a = newProbe()
        const save = vi.fn()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: RAW, onCommit: save })))
        act(() => a.handle?.edit())
        await editorOf('note:a', 'x')
        await act(async () => a.handle?.submit())
        expect(save).not.toHaveBeenCalled()
        expect(a.handle?.isEditing()).toBe(false)
    })

    test('leaves an empty box open', async () => {
        const a = newProbe()
        const send = vi.fn()
        const box = { surfaceId: 'reply:a', probe: a, startOpen: true, stayOpenOnCommit: true }
        render(page(surface({ ...box, onCommit: send })))
        await editorOf('reply:a', '')
        await act(async () => a.handle?.submit())
        expect(send).not.toHaveBeenCalled()
        typeAtEnd(await editorOf('reply:a', ''), 'hi')
        await act(async () => a.handle?.submit())
        expect(send.mock.calls).toEqual([['hi']])
    })

    test('that is too complex for the editor is never saved', async () => {
        const a = newProbe()
        const save = vi.fn()
        const note = surface({
            surfaceId: 'note:a',
            probe: a,
            value: UNREADABLE_MARKDOWN,
            commitOnDisplace: true,
            onCommit: save,
        })
        const other = surface({ surfaceId: 'note:b', probe: newProbe(), startOpen: true })
        const { rerender } = render(page(note))
        const edit = async () => {
            await act(async () => a.handle?.edit())
            return editorOf('note:a', UNREADABLE_MARKDOWN)
        }
        const editor = await edit()
        expect(editor.view.dom.textContent).toContain('This text is too complex to edit here.')
        act(() => a.slots?.commands.toggleBold())
        await act(async () => a.handle?.submit())
        expect(a.handle?.isEditing()).toBe(false)
        await edit()
        act(() => a.handle?.cancel())
        await edit()
        await act(async () => rerender(page(note, other)))
        await act(async () => rerender(page(note)))
        await edit()
        await act(async () => rerender(page()))
        expect(save).not.toHaveBeenCalled()
        expect(notices).toEqual([])
    })

    test('of a draft is sent', async () => {
        const a = newProbe()
        const send = vi.fn()
        render(
            page(
                surface({
                    surfaceId: 'reply:a',
                    probe: a,
                    value: 'half',
                    startOpen: true,
                    onRelease: () => {},
                    onCancel: () => {},
                    onCommit: send,
                })
            )
        )
        await editorOf('reply:a', 'half')
        await act(async () => a.handle?.submit())
        expect(send).toHaveBeenCalledExactlyOnceWith('half')
    })
})

// The saved text of the edit is then older than the text that the first save writes
describe('the old text again, after another text is on its way', () => {
    test('is saved while the first save runs', async () => {
        const a = newProbe()
        const { promise } = openSave()
        const save = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        save.mockResolvedValue()
        const other = surface({ surfaceId: 'note:b', probe: newProbe(), startOpen: true })
        const note = surface({
            surfaceId: 'note:a',
            probe: a,
            value: 'one',
            commitOnDisplace: true,
            onCommit: save,
            onCancel: () => {},
        })
        const { rerender } = render(page(note))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' A')
        await act(async () => a.handle?.submit())
        await act(async () => a.handle?.edit())
        replaceText(await editorOf('note:a', 'one A'), 'one')
        await act(async () => rerender(page(note, other)))
        expect(save.mock.calls).toEqual([['one A'], ['one']])
    })

    test('is saved after a new mount in one step', async () => {
        const save = vi.fn()
        const box = (key: string) =>
            page(
                h(TestSurface, {
                    key,
                    surfaceId: 'note:a',
                    probe: newProbe(),
                    value: 'one',
                    startOpen: true,
                    commitOnDisplace: true,
                    onCommit: save,
                })
            )
        const { rerender } = render(box('wide'))
        typeAtEnd(await editorOf('note:a', 'one'), ' more')
        await act(async () => rerender(box('phone')))
        replaceText(await editorOf('note:a', 'one more'), 'one')
        await act(async () => rerender(page()))
        expect(save.mock.calls).toEqual([['one more'], ['one']])
    })

    test('empties the draft of a reply', async () => {
        const box = (key: string) =>
            page(h(ReplyBox, { key, surfaceId: 'reply:a', probe: newProbe() }))
        const { rerender } = render(box('wide'))
        typeAtEnd(await editorOf('reply:a', ''), 'half')
        await act(async () => rerender(box('phone')))
        replaceText(await editorOf('reply:a', 'half'), '')
        await act(async () => rerender(page()))
        await act(async () => rerender(box('wide')))
        await editorOf('reply:a', '')
    })
})

test('the type of `onCommit` takes a promise or nothing, and no transaction', () => {
    type OnCommit = LazyEditorProps['onCommit']
    expectTypeOf<() => Promise<string>>().toExtend<OnCommit>()
    expectTypeOf<() => Transaction>().not.toExtend<OnCommit>()
    // A caller with nothing to give back needs no `return`
    const nothing: OnCommit = () => {}
    expect(nothing('')).toBeUndefined()
})

describe('a save that never ends', () => {
    test('does not hide a newer record', async () => {
        const a = newProbe()
        const save = vi.fn(() => new Promise<void>(() => {}))
        const note = (value: string) =>
            page(surface({ surfaceId: 'note:a', probe: a, value, onCommit: save }))
        const { rerender } = render(note('one'))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' A')
        await act(async () => a.handle?.submit())
        // The record has the text of the save before the server answers
        await act(async () => rerender(note('one A')))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one A')
        await act(async () => a.handle?.cancel())

        await act(async () => rerender(note('newer')))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'newer')
    })
})

describe('a save that the server refuses later', () => {
    test('ends the edit at once, and the text comes back at the next one', async () => {
        const a = newProbe()
        const { promise, reject } = openSave()
        const save = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        save.mockResolvedValue()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' more')
        await act(async () => a.handle?.submit())
        expect(a.handle?.isEditing()).toBe(false)
        await act(async () => reject(new Error('no')))
        expect(notices).toHaveLength(1)

        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one more')
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenLastCalledWith('one more')
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one')
    })

    test('an edit during the save starts with the text of the save', async () => {
        const a = newProbe()
        const { promise, reject } = openSave()
        const save = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' more')
        await act(async () => a.handle?.submit())
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one more')
        await act(async () => reject(new Error('no')))
        // It changed nothing in this edit, but the text is not saved
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenCalledTimes(2)
        expect(save).toHaveBeenLastCalledWith('one more')
    })

    test('an old failure does not bring back an older text', async () => {
        const a = newProbe()
        const { promise, reject } = openSave()
        const save = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        save.mockResolvedValue()
        const note = (value: string) =>
            page(surface({ surfaceId: 'note:a', probe: a, value, onCommit: save }))
        const { rerender } = render(note('one'))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' two')
        await act(async () => a.handle?.submit())
        await act(async () => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one two'), ' three')
        await act(async () => a.handle?.submit())
        await act(async () => reject(new Error('no')))
        await act(async () => rerender(note('one two three')))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one two three')
    })

    test('a box that stays open gets its text back, but not over a new one', async () => {
        const reply = newProbe()
        const sends = [openSave(), openSave()]
        const send = vi.fn<(text: string) => Promise<void>>()
        for (const { promise } of sends) send.mockReturnValueOnce(promise)
        send.mockResolvedValue()
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit: send })))
        typeAtEnd(await editorOf('reply:a', ''), 'first')
        await act(async () => reply.handle?.submit())
        await editorOf('reply:a', '')
        await act(async () => sends[0].reject(new Error('no')))
        await editorOf('reply:a', 'first')

        await act(async () => reply.handle?.submit())
        typeAtEnd(await editorOf('reply:a', ''), 'second')
        await act(async () => sends[1].reject(new Error('no')))
        await editorOf('reply:a', 'second')
        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenLastCalledWith('second')
        await act(async () => reply.handle?.edit())
        await editorOf('reply:a', 'first')
        expect(notices).toHaveLength(2)
    })

    test('a message that is too complex for the editor comes back as it was, and alone', async () => {
        const reply = newProbe()
        const sends = [openSave(), openSave()]
        const send = vi.fn<(text: string) => Promise<void>>()
        for (const { promise } of sends) send.mockReturnValueOnce(promise)
        send.mockResolvedValue()
        createDraftStore().stash('reply:a', UNREADABLE_MARKDOWN)
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit: send })))
        await editorOf('reply:a', UNREADABLE_MARKDOWN)
        await act(async () => reply.handle?.submit())
        typeAtEnd(await editorOf('reply:a', ''), 'second')
        await act(async () => reply.handle?.submit())
        await editorOf('reply:a', '')
        await act(async () => {
            for (const { reject } of sends) reject(new Error('no'))
        })
        const editor = await editorOf('reply:a', UNREADABLE_MARKDOWN)
        expect(editor.view.editable).toBe(false)

        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenLastCalledWith(UNREADABLE_MARKDOWN.trim())
        await editorOf('reply:a', 'second')
        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenLastCalledWith('second')
        await editorOf('reply:a', '')
        expect(screen.queryByTestId('editor-draft')).toBeNull()
    })

    test('Discard takes such a message out of its box, and the next one goes out', async () => {
        const reply = newProbe()
        const send = vi.fn<(text: string) => Promise<void>>()
        send.mockRejectedValueOnce(new Error('no')).mockResolvedValue()
        createDraftStore().stash('reply:a', UNREADABLE_MARKDOWN)
        render(page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit: send })))
        await editorOf('reply:a', UNREADABLE_MARKDOWN)
        await act(async () => reply.handle?.submit())
        await editorOf('reply:a', UNREADABLE_MARKDOWN)
        await eventually(() => expect(screen.queryByTestId('editor-draft-copy')).not.toBeNull())
        expect(screen.getByTestId('editor-draft').textContent).toContain('too complex to edit')
        // The editor shows it already
        expect(screen.queryByTestId('editor-draft-text')).toBeNull()

        const discard = screen.getByTestId('editor-draft-discard')
        await act(async () => void fireEvent.click(discard))
        expect(screen.queryByTestId('editor-draft')).toBeNull()
        act(() => reply.handle?.edit())
        typeAtEnd(await editorOf('reply:a', ''), 'next')
        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenLastCalledWith('next')
        await editorOf('reply:a', '')
    })

    test('stays after an edit that began with a newer record', async () => {
        const a = newProbe()
        const { promise, reject } = openSave()
        const save = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        save.mockResolvedValue()
        const note = (value: string) =>
            page(surface({ surfaceId: 'note:a', probe: a, value, onCommit: save }))
        const { rerender } = render(note('one'))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' A')
        await act(async () => a.handle?.submit())
        await act(async () => rerender(note('newer')))
        await act(async () => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'newer'), ' C')
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenLastCalledWith('newer C')
        await act(async () => reject(new Error('no')))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one A')
    })

    test('a refused message does not take the focus from another input', async () => {
        const reply = newProbe()
        const { promise, reject } = openSave()
        const send = vi.fn<(text: string) => Promise<void>>().mockReturnValueOnce(promise)
        render(
            h(
                'div',
                null,
                page(h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit: send })),
                h('input', { 'data-testid': 'title' })
            )
        )
        typeAtEnd(await editorOf('reply:a', ''), 'first')
        await act(async () => reply.handle?.submit())
        const title = document.querySelector<HTMLInputElement>('[data-testid="title"]')
        act(() => title?.focus())
        await act(async () => reject(new Error('no')))
        await editorOf('reply:a', 'first')
        expect(document.activeElement).toBe(title)
    })

    test('Escape drops only the text of its own edit, and not a refused one', async () => {
        const a = newProbe()
        const saves = [openSave(), openSave()]
        const save = vi.fn<(text: string) => Promise<void>>()
        for (const { promise } of saves) save.mockReturnValueOnce(promise)
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        const typeOver = async (before: string) => {
            await act(async () => a.handle?.edit())
            typeAtEnd(await editorOf('note:a', before), ' B')
        }
        await act(async () => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' A')
        await act(async () => a.handle?.submit())

        // The refusal comes before the cancel
        await typeOver('one A')
        await act(async () => saves[0].reject(new Error('no')))
        await act(async () => a.handle?.cancel())
        // The edit begins with the refused text
        await typeOver('one A')
        await act(async () => a.handle?.cancel())

        // The refusal comes after the cancel
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one A')
        await act(async () => a.handle?.submit())
        await typeOver('one A')
        await act(async () => a.handle?.cancel())
        await act(async () => saves[1].reject(new Error('no')))
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one A')
    })

    test('a mutation of core shows its message, and the editor no second one', async () => {
        const a = newProbe()
        function Note() {
            const save = useMutation({
                mutationFn: async (_text: string) => {
                    throw new UserError('This record is locked')
                },
            })
            return h(TestSurface, {
                surfaceId: 'note:a',
                probe: a,
                value: 'one',
                onCommit: text => save.mutateAsync(text),
            })
        }
        render(page(h(Note)))
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' more')
        await act(async () => a.handle?.submit())
        await eventually(() => expect(notices).not.toHaveLength(0))
        await act(async () => {})
        expect(notices.map(({ body }) => body)).toEqual(['This record is locked'])
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one more')
    })
})
