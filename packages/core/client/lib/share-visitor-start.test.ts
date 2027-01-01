// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { currentDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, isSessionStarted } from '@tinycld/core/client/lib/session'
import { useShareVisitor } from '@tinycld/core/client/lib/share-visitor'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { ShareVisitorAnswer } from '@tinycld/core/shared/lib/share-visitor'
import type { DetachedWindowAPI } from 'happy-dom'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// A document that loads at a public page: no other part of the app starts the session there. A file of its own, because a
// session that started stays.
let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.setURL(server.url)
    setActiveServer(server.url)
})

afterAll(async () => {
    cleanup()
    await currentSession()?.close()
    await server?.stop()
})

test('it starts the session, and waits for it before it answers', async () => {
    expect(isSessionStarted()).toBe(false)
    const answer: ShareVisitorAnswer = { kind: 'member', role: 'editor', href: '/a/widgets' }
    const ask = vi.fn(async () => answer)
    const seen: string[] = []
    const { result } = renderHook(() => {
        const visitor = useShareVisitor(ask, 'token')
        seen.push(visitor.kind)
        return visitor
    })
    // Never `anonymous` before the session: the page would open the link for a person who goes to the app
    expect(seen[0]).toBe('loading')
    expect(isSessionStarted()).toBe(true)
    await waitFor(() => expect(result.current).toEqual({ kind: 'anonymous' }))
    await act(async () => {
        await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
    })
    // A connection that closes before it is open prints an error
    await waitFor(() => expect(currentDb()?.connection.status()).toBe('open'))
    await waitFor(() => expect(result.current).toEqual(answer))
})
