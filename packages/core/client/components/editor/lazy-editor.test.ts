// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import {
    editorOf,
    liveEditor,
    newProbe,
    type SurfaceProps,
    TestSurface,
} from '@tinycld/core/client/internal/lib/editor/editor-test-surface'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    dropSurfaceDraft,
    EditorSingletonProvider,
    useDraft,
    useDraftStore,
} from '@tinycld/core/client/lib/editor/warm'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// Each test uses the real shared editor. What it proves is that no typed character goes away, or goes to the record of
// another surface. A fake editor cannot show that: it has no moment at which its text is gone.

// The Markdown writer needs characters of the private use area that the text does not use, and it throws without them
const PRIVATE_USE_COUNT = 0x1900
const UNWRITABLE = Array.from({ length: PRIVATE_USE_COUNT }, (_, i) =>
    String.fromCharCode(0xe000 + i)
).join('')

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
    for (const id of ['note:a', 'note:b', 'note:c', 'reply:a']) dropSurfaceDraft(id)
})

const page = (...surfaces: ReactNode[]) => h(EditorSingletonProvider, null, ...surfaces)

const surface = (props: SurfaceProps) => h(TestSurface, { key: props.surfaceId, ...props })

/** A reply box: it keeps its text as a draft, and it never sends by itself. */
function ReplyBox(props: SurfaceProps) {
    const drafts = useDraftStore()
    const draft = useDraft(props.surfaceId) ?? ''
    return h(TestSurface, {
        startOpen: true,
        stayOpenOnCommit: true,
        value: draft,
        onRelease: (text: string) => drafts?.stash(props.surfaceId, text),
        ...props,
    })
}

describe('another surface takes the editor', () => {
    test('an edit of a record is saved, to its own record', async () => {
        const a = newProbe()
        const b = newProbe()
        const saveA = vi.fn()
        const saveB = vi.fn()
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value: 'one',
                    commitOnDisplace: true,
                    onCommit: saveA,
                }),
                surface({ surfaceId: 'note:b', probe: b, value: 'two', onCommit: saveB })
            )
        )
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' and more')
        })
        await act(async () => b.handle?.edit())

        await editorOf('note:b', 'two')
        expect(saveA).toHaveBeenCalledExactlyOnceWith('one and more')
        expect(saveB).not.toHaveBeenCalled()
        expect(a.handle?.isEditing()).toBe(false)
    })

    test('a reply keeps its text as a draft, and gets it back', async () => {
        const reply = newProbe()
        const note = newProbe()
        const send = vi.fn()
        render(
            page(
                h(ReplyBox, { surfaceId: 'reply:a', probe: reply, onCommit: send }),
                surface({ surfaceId: 'note:b', probe: note, value: 'two' })
            )
        )
        const editor = await editorOf('reply:a', '')
        act(() => {
            editor.commands.insertContent('half a thought')
        })
        await act(async () => note.handle?.edit())
        await editorOf('note:b', 'two')
        expect(send).not.toHaveBeenCalled()

        await act(async () => reply.handle?.edit())
        await editorOf('reply:a', 'half a thought')
        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenCalledExactlyOnceWith('half a thought')
        // It stays open and empty for the next one
        const next = await editorOf('reply:a', '')
        act(() => {
            next.commands.insertContent('second')
        })
        await act(async () => reply.handle?.submit())
        expect(send).toHaveBeenLastCalledWith('second')
    })

    test('two surfaces that take it at the same time lose nothing of the first', async () => {
        const probes = { a: newProbe(), b: newProbe(), c: newProbe() }
        const save = vi.fn()
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: probes.a,
                    commitOnDisplace: true,
                    onCommit: save,
                }),
                surface({ surfaceId: 'note:b', probe: probes.b, value: 'two', onCommit: save }),
                surface({ surfaceId: 'note:c', probe: probes.c, value: 'three', onCommit: save })
            )
        )
        act(() => probes.a.handle?.edit())
        const editor = await editorOf('note:a', '')
        await act(async () => {
            editor.commands.insertContent('typed')
            probes.b.handle?.edit()
            probes.c.handle?.edit()
        })
        await editorOf('note:c', 'three')
        expect(save).toHaveBeenCalledExactlyOnceWith('typed')
    })

    test('a surface that neither saves nor keeps a draft gets its text back', async () => {
        const a = newProbe()
        const b = newProbe()
        const save = vi.fn()
        render(
            page(
                surface({ surfaceId: 'note:a', probe: a, value: '# one', onCommit: save }),
                surface({ surfaceId: 'note:b', probe: b, value: 'two' })
            )
        )
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' more')
        })
        await act(async () => b.handle?.edit())
        await editorOf('note:b', 'two')

        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one more')
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenCalledExactlyOnceWith('# one more')

        // The saved text is not a kept one any more
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one')
    })
})

describe('the surface goes away', () => {
    test('an edit is saved', async () => {
        const a = newProbe()
        const save = vi.fn()
        const { rerender } = render(
            page(surface({ surfaceId: 'note:a', probe: a, commitOnDisplace: true, onCommit: save }))
        )
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', '')
        act(() => {
            editor.commands.insertContent('typed')
        })
        await act(async () => rerender(page()))
        expect(save).toHaveBeenCalledExactlyOnceWith('typed')
    })

    test('an edit is saved when a parent shows the next surface in the same step', async () => {
        const saveA = vi.fn()
        const saveB = vi.fn()
        const note = (surfaceId: string, value: string, onCommit: () => void) =>
            page(
                surface({
                    surfaceId,
                    probe: newProbe(),
                    value,
                    startOpen: true,
                    commitOnDisplace: true,
                    onCommit,
                })
            )
        const { rerender } = render(note('note:a', 'one', saveA))
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' more')
        })
        await act(async () => rerender(note('note:b', 'two', saveB)))
        await editorOf('note:b', 'two')
        expect(saveA).toHaveBeenCalledExactlyOnceWith('one more')
        expect(saveB).not.toHaveBeenCalled()
    })

    // The parent gives no key, so the same component now shows another record
    test('the text of one record never goes to the next record', async () => {
        const saveA = vi.fn()
        const saveB = vi.fn()
        const probe = newProbe()
        const note = (surfaceId: string, value: string, onCommit: () => void) =>
            page(
                h(TestSurface, {
                    key: 'same',
                    surfaceId,
                    probe,
                    value,
                    commitOnDisplace: true,
                    onCommit,
                })
            )
        const { rerender } = render(note('note:a', 'one', saveA))
        act(() => probe.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' more')
        })
        await act(async () => rerender(note('note:b', 'two', saveB)))
        expect(saveA).toHaveBeenCalledExactlyOnceWith('one more')
        expect(saveB).not.toHaveBeenCalled()
        expect(probe.handle?.isEditing()).toBe(false)

        await act(async () => probe.handle?.edit())
        await editorOf('note:b', 'two')
    })

    test('a reply keeps its text as a draft', async () => {
        const box = () => page(h(ReplyBox, { surfaceId: 'reply:a', probe: newProbe() }))
        const { rerender } = render(box())
        const editor = await editorOf('reply:a', '')
        act(() => {
            editor.commands.insertContent('half')
        })
        await act(async () => rerender(page()))
        await act(async () => rerender(box()))
        await editorOf('reply:a', 'half')
    })
})

describe('the start of a session', () => {
    test('a press before the editor is loaded opens the text of the surface', async () => {
        const a = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one' })))
        // Nobody asked for the editor before this press
        act(() => a.handle?.edit())
        await editorOf('note:a', 'one')
    })

    test('a second call of `edit` keeps the typed text', async () => {
        const a = newProbe()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one' })))
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' more')
        })
        await act(async () => a.handle?.edit())
        await editorOf('note:a', 'one more')
    })

    test('a change of the placeholder or of the write gate keeps the typed text', async () => {
        const a = newProbe()
        const note = (editorOptions: SurfaceProps['editorOptions']) =>
            page(surface({ surfaceId: 'note:a', probe: a, value: 'one', editorOptions }))
        const { rerender } = render(note({ placeholder: 'First', editable: false }))
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        expect(editor.isEditable).toBe(false)
        await act(async () => rerender(note({ placeholder: 'First', editable: true })))
        expect(liveEditor()?.isEditable).toBe(true)
        act(() => {
            liveEditor()?.commands.insertContentAt(4, ' more')
        })
        await act(async () => rerender(note({ placeholder: 'Second', editable: true })))
        await editorOf('note:a', 'one more')
    })

    test('an update of the record does not change what counts as no edit', async () => {
        const a = newProbe()
        const save = vi.fn()
        const cancel = vi.fn()
        const note = (value: string) =>
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value,
                    onCommit: save,
                    onCancel: cancel,
                })
            )
        const { rerender } = render(note('one'))
        act(() => a.handle?.edit())
        await editorOf('note:a', 'one')
        await act(async () => rerender(note('changed by another person')))
        await act(async () => a.handle?.edit())
        await act(async () => a.handle?.submit())
        expect(cancel).toHaveBeenCalledOnce()
        expect(save).not.toHaveBeenCalled()
    })
})

describe('the end of a session', () => {
    test('two quick calls of `submit` save one time', async () => {
        const a = newProbe()
        const save = vi.fn()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        act(() => a.handle?.edit())
        await editorOf('note:a', 'one')
        await act(async () => {
            a.handle?.submit()
            a.handle?.submit()
        })
        expect(save).toHaveBeenCalledOnce()
    })

    test('a submit with no editor writes nothing', async () => {
        const a = newProbe()
        const save = vi.fn()
        render(
            page(
                surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save }),
                surface({ surfaceId: 'note:b', probe: newProbe(), value: 'two', startOpen: true })
            )
        )
        await editorOf('note:b', 'two')
        await act(async () => a.handle?.submit())
        expect(save).not.toHaveBeenCalled()
    })

    test('a cancelled box can open and save again', async () => {
        const a = newProbe()
        const save = vi.fn()
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value: 'one',
                    startOpen: true,
                    onCommit: save,
                    onCancel: () => {},
                })
            )
        )
        await editorOf('note:a', 'one')
        await act(async () => a.handle?.cancel())
        await act(async () => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, ' more')
        })
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenCalledExactlyOnceWith('one more')
    })
})

describe('a text that cannot be written as Markdown', () => {
    test('stays in the editor, with a message, and is saved later', async () => {
        const a = newProbe()
        const save = vi.fn()
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, UNWRITABLE)
        })
        await act(async () => a.handle?.submit())
        expect(save).not.toHaveBeenCalled()
        expect(notices).toHaveLength(1)
        expect(logged).toHaveBeenCalledWith('[core.editor.lazy.save]', expect.any(Error), {
            surfaceId: 'note:a',
        })
        expect(a.handle?.isEditing()).toBe(true)

        act(() => {
            liveEditor()?.commands.setContent('two')
        })
        await act(async () => a.handle?.submit())
        expect(save).toHaveBeenCalledExactlyOnceWith('two')
    })

    test('comes back when the surface opens again after another one took the editor', async () => {
        const a = newProbe()
        const b = newProbe()
        const save = vi.fn()
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value: 'one',
                    commitOnDisplace: true,
                    onCommit: save,
                }),
                surface({ surfaceId: 'note:b', probe: b, value: 'two' })
            )
        )
        act(() => a.handle?.edit())
        const editor = await editorOf('note:a', 'one')
        act(() => {
            editor.commands.insertContentAt(4, UNWRITABLE)
        })
        await act(async () => b.handle?.edit())
        await editorOf('note:b', 'two')
        expect(save).not.toHaveBeenCalled()
        expect(notices).toHaveLength(1)

        await act(async () => a.handle?.edit())
        await editorOf('note:a', `one${UNWRITABLE}`)
    })

    test('a save that throws ends no session', async () => {
        const a = newProbe()
        const save = vi.fn(() => {
            throw new Error('no')
        })
        render(page(surface({ surfaceId: 'note:a', probe: a, value: 'one', onCommit: save })))
        act(() => a.handle?.edit())
        await editorOf('note:a', 'one')
        await act(async () => a.handle?.submit())
        expect(notices).toHaveLength(1)
        expect(a.handle?.isEditing()).toBe(true)
    })
})
