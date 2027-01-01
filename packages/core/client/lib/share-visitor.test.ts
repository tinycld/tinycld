// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { currentDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { useShareVisitor } from '@tinycld/core/client/lib/share-visitor'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { ShareVisitorAnswer } from '@tinycld/core/shared/lib/share-visitor'
import type { DetachedWindowAPI } from 'happy-dom'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    // The app on web talks to the server of its page
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.setURL(server.url)
    setActiveServer(server.url)
    // As a page of the app does
    startSession()
})

afterAll(async () => {
    await currentSession()?.close()
    await server?.stop()
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

// The tests before the first call have no user, and the last one signs out
async function signIn() {
    if (currentDb() !== null) return
    await act(async () => {
        await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
    })
    // A connection that closes before it is open prints an error
    await waitFor(() => expect(currentDb()?.connection.status()).toBe('open'))
}

const MEMBER: ShareVisitorAnswer = { kind: 'member', role: 'editor', href: '/a/widgets' }

const answers = (answer: ShareVisitorAnswer) => vi.fn(async () => answer)

// A new link for each test: an answer is kept for its link
const show = (ask: () => Promise<ShareVisitorAnswer>, link = newId()) =>
    renderHook(props => useShareVisitor(ask, props.link), { initialProps: { link } })

test('it asks nothing with no sign-in', async () => {
    const ask = answers(MEMBER)
    const { result } = show(ask)
    // The app first finds out that nobody is signed in
    await waitFor(() => expect(result.current).toEqual({ kind: 'anonymous' }))
    expect(ask).not.toHaveBeenCalled()
})

test('a sign-in on the page of the link asks the server', async () => {
    const ask = answers(MEMBER)
    const { result } = show(ask)
    await waitFor(() => expect(result.current).toEqual({ kind: 'anonymous' }))
    await signIn()
    await waitFor(() => expect(result.current).toEqual(MEMBER))
})

test('a signed-in visitor gets the answer of the server, after a moment of loading', async () => {
    await signIn()
    const ask = answers(MEMBER)
    const { result } = show(ask)
    expect(result.current).toEqual({ kind: 'loading' })
    await waitFor(() => expect(result.current).toEqual(MEMBER))
    expect(ask).toHaveBeenCalledTimes(1)
})

test('another link gets its own answer', async () => {
    await signIn()
    const stranger: ShareVisitorAnswer = { kind: 'visitor', role: null, href: null }
    const ask = vi.fn().mockResolvedValueOnce(MEMBER).mockResolvedValueOnce(stranger)
    const { result, rerender } = show(ask)
    await waitFor(() => expect(result.current).toEqual(MEMBER))
    rerender({ link: newId() })
    // The answer of the first link must not show for the second one, also for a moment
    expect(result.current).toEqual({ kind: 'loading' })
    await waitFor(() => expect(result.current).toEqual(stranger))
})

test('a failure gives the page of the link, with one line in the log', async () => {
    await signIn()
    const warn = vi.spyOn(log, 'warn')
    const { result } = show(async () => {
        throw new Error('no answer')
    })
    await waitFor(() => expect(result.current).toEqual({ kind: 'visitor', role: null, href: null }))
    expect(warn).toHaveBeenCalledTimes(1)
})

test('a sign-out gives anonymous', async () => {
    await signIn()
    const { result } = show(answers(MEMBER))
    await waitFor(() => expect(result.current).toEqual(MEMBER))
    const signedOut = await act(async () => await currentSession()?.auth.signOut())
    expect(result.current).toEqual({ kind: 'anonymous' })
    // The request to the server still runs. A server that stops before the answer resets its connection
    expect(await signedOut?.server).toMatchObject({ serverEnded: true })
})
