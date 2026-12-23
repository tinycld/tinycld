// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, render, waitFor } from '@testing-library/react'
import {
    lookupLabel,
    setMentionLabels,
} from '@tinycld/core/client/internal/lib/editor/rich/mention-node'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { editorOf, liveEditor, newProbe, TestSurface } from '../editor-test-surface'
import { createDraftStore } from './draft-store'
import { EditorSingletonProvider } from './editor-singleton'
import { keepUnsavedText, unsavedTextOf } from './unsaved-text-store'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

// A web page has only the server of its own address, and the page of the test has none
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    setActiveServer(server.url)
    await currentSession()?.signIn(OWNER, PASSWORD)
})

afterEach(async () => {
    cleanup()
    await currentSession()?.auth.signOut()
    setActiveServer(null)
})

const changeUser = () => currentSession()?.signIn(MEMBER, PASSWORD)

test('the draft of one user is gone for the next user', async () => {
    const drafts = createDraftStore()
    const owner = currentDb()?.key ?? null
    expect(owner).not.toBeNull()
    drafts.stash('note:1', 'half a sentence')
    keepUnsavedText(owner, 'note:1', '<p>half</p>')
    await changeUser()
    expect(createDraftStore().take('note:1')).toBeNull()
    expect(unsavedTextOf('note:1')).toBeNull()

    // A screen of the first user goes away after the change, and its read of the editor comes later still
    drafts.stash('note:1', 'half a sentence')
    keepUnsavedText(owner, 'note:1', '<p>half</p>')
    expect(createDraftStore().take('note:1')).toBeNull()
    expect(unsavedTextOf('note:1')).toBeNull()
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
    const parked = await waitFor(() => {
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
