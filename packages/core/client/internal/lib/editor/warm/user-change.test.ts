// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, render } from '@testing-library/react'
import {
    lookupLabel,
    setMentionLabels,
} from '@tinycld/core/client/internal/lib/editor/rich/mention-node'
import { onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import {
    editorOf,
    eventually,
    liveEditor,
    loadEditor,
    newProbe,
    TestSurface,
} from '../editor-test-surface'
import { createDraftStore } from './draft-store'
import { EditorSingletonProvider } from './editor-singleton'
import { holdText, markUnsaved, textsToShow } from './kept-texts'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

// A web page has only the server of its own address, and the page of the test has none
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))

let server: TestServer

beforeAll(loadEditor)

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    setActiveServer(server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
})

// No sign-out: it does not wait for its request, and the server would stop before the answer. Each test signs in again.
afterEach(() => {
    cleanup()
    setActiveServer(null)
})

const changeUser = () => currentSession()?.signIn(MEMBER, PASSWORD)

test('the draft of one user is gone for the next user', async () => {
    const drafts = createDraftStore()
    const owner = currentDb()?.key ?? null
    expect(owner).not.toBeNull()
    const keep = () => {
        const html = Promise.resolve('<p>half</p>')
        drafts.stash('note:1', 'half a sentence')
        markUnsaved(holdText({ owner, surfaceId: 'note:1', html, isSent: false, value: '' }))
    }
    keep()
    expect(textsToShow('note:1', 'one')).toHaveLength(1)
    await changeUser()
    expect(createDraftStore().take('note:1')).toBeNull()
    expect(textsToShow('note:1', 'one')).toHaveLength(0)

    // A screen of the first user goes away after the change, and its read of the editor comes later still
    keep()
    expect(createDraftStore().take('note:1')).toBeNull()
    expect(textsToShow('note:1', 'one')).toHaveLength(0)
})

test.each([
    { commitOnDisplace: true },
    { onRelease: true },
])('an edit that a change of the user ends calls nothing: %j', async ({
    commitOnDisplace = false,
    onRelease = false,
}) => {
    const probe = newProbe()
    const calls = vi.fn()
    const stopNotices = onErrorNotice(calls)
    render(
        h(
            EditorSingletonProvider,
            null,
            h(TestSurface, {
                surfaceId: 'note:1',
                probe,
                value: 'one',
                commitOnDisplace,
                onCommit: calls,
                onCancel: calls,
                onRelease: onRelease ? calls : undefined,
            })
        )
    )
    act(() => probe.handle?.edit())
    const editor = await editorOf('note:1', 'one')
    act(() => {
        editor.commands.insertContentAt(4, ' secret')
    })
    await act(async () => {
        await changeUser()
    })
    await eventually(() => expect(editor.isDestroyed).toBe(true))
    await act(async () => {})
    stopNotices()
    expect(calls).not.toHaveBeenCalled()
    expect(textsToShow('note:1', 'one')).toHaveLength(0)
})

test('a save that fails after the change of the user gives no message and keeps no text', async () => {
    const probe = newProbe()
    const { promise, reject } = Promise.withResolvers<void>()
    const notice = vi.fn()
    const stopNotices = onErrorNotice(notice)
    render(
        h(
            EditorSingletonProvider,
            null,
            h(TestSurface, {
                surfaceId: 'note:1',
                probe,
                value: 'one',
                onCommit: () => promise,
            })
        )
    )
    act(() => probe.handle?.edit())
    const editor = await editorOf('note:1', 'one')
    act(() => {
        editor.commands.insertContentAt(4, ' secret')
    })
    await act(async () => probe.handle?.submit())
    await act(async () => {
        await changeUser()
    })
    await act(async () => reject(new Error('no')))
    stopNotices()
    expect(notice).not.toHaveBeenCalled()
    expect(textsToShow('note:1', 'one')).toHaveLength(0)
})

test('the editor keeps nothing of the user before', async () => {
    const probe = newProbe()
    const page = (isOpen: boolean) =>
        h(
            EditorSingletonProvider,
            null,
            isOpen && h(TestSurface, { surfaceId: 'note:1', probe, value: 'one' })
        )
    const { rerender } = render(page(true))
    act(() => probe.handle?.edit())
    const first = await editorOf('note:1', 'one')
    act(() => {
        first.commands.insertContentAt(4, ' secret')
    })
    setMentionLabels('people', [{ id: 'p1', label: 'Ada' }])

    await act(async () => {
        await changeUser()
        rerender(page(false))
    })
    const parked = await eventually(() => {
        const editor = liveEditor()
        if (editor === null || editor === first) throw new Error('no new editor')
        return editor
    })
    expect(parked.getText()).toBe('')
    expect(parked.can().undo?.()).toBe(false)
    expect(document.body.textContent).not.toContain('secret')
    expect(first.isDestroyed).toBe(true)

    expect(lookupLabel(['people'], 'p1')).toBe('someone')
})
