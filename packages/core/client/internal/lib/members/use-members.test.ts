// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { act, cleanup, waitFor } from '@testing-library/react'
import { useMembers } from '@tinycld/core/client/internal/lib/members/use-members'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { currentDb, type Db } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, type Session } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { DetachedWindowAPI } from 'happy-dom'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

// The state of a member is not live: these tests cover when the hook reads it again

let server: TestServer
let session: Session
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
    // The app on web talks to the server of its page
    const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI }
    happyDOM.setURL(server.url)
    setActiveServer(server.url)
    const opened = currentSession()
    if (opened === null) throw new Error('the app has no session')
    session = opened
    await session.signIn('user@tinycld.org', 'TestUser1234!')
    db = currentDb() as Db
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    // The answer of one test must not serve the next one
    db.queryClient.clear()
})

afterAll(async () => {
    db?.close()
    await server?.stop()
})

const renderMembers = () => renderLiveHook(() => useMembers(), { db })

function newInvite(role = 'member') {
    const id = newId()
    const email = `${id.toLowerCase()}@example.test`
    return { id, email, send: () => session.auth.admin.invite({ id, email, role }) }
}

test('the members come in the order of the roles, then of the names', async () => {
    const { until } = renderMembers()
    await until(({ members, isReady }) => {
        expect(isReady).toBe(true)
        expect(members.map(({ name }) => name)).toEqual([
            'Admin',
            'Test User',
            'Collaborator Tester',
        ])
        expect(members.map(({ state }) => state)).toEqual(['active', 'active', 'active'])
        expect(members.find(({ isSelf }) => isSelf)?.email).toBe('user@tinycld.org')
    })
})

test('an invite of another manager comes with its state, and the state follows the member', async () => {
    const { until } = renderMembers()
    await until(({ members }) => expect(members[0]?.state).toBe('active'))
    const { id, send } = newInvite()
    let token = ''
    const stateOf = (state: string) => (value: ReturnType<typeof useMembers>) =>
        expect(value.members.find(member => member.id === id)?.state).toBe(state)

    await until(stateOf('invited'), async () => {
        token = (await send()).invite.token
    })
    await until(stateOf('active'), async () => {
        const answer = await server.fetch('/api/auth/invite/accept', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token, name: 'Ann Arbor', password: 'NewUser12345!' }),
        })
        expect(answer.ok, await answer.text()).toBe(true)
    })
    await until(stateOf('disabled'), () => session.auth.admin.update(id, { disabled: true }))
    await until(
        ({ members }) => expect(members.some(member => member.id === id)).toBe(false),
        async () => {
            await session.auth.reauth({ password: 'TestUser1234!' })
            await session.auth.admin.remove(id)
        }
    )
})

test('it reads all pages of the states', async () => {
    const users = session.auth.admin.users.bind(session.auth.admin)
    const read = vi
        .spyOn(session.auth.admin, 'users')
        .mockImplementation(page => users({ ...page, limit: 2 }))
    const { until } = renderMembers()
    await until(({ members }) => {
        expect(members.length).toBeGreaterThan(2)
        expect(members.every(({ state }) => state !== null)).toBe(true)
    })
    expect(read.mock.calls.length).toBeGreaterThan(1)
})

test('with no answer, a member has no state, and a new try gives it', async () => {
    db.queryClient.setDefaultOptions({ queries: { retry: false } })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = vi
        .spyOn(session.auth.admin, 'users')
        .mockRejectedValue(new TypeError('Failed to fetch'))
    const { result, until } = renderMembers()
    await until(({ members, statesFailed }) => {
        expect(statesFailed).toBe(true)
        expect(members.length).toBeGreaterThan(0)
        expect(members.every(({ state }) => state === null)).toBe(true)
    })
    read.mockRestore()
    act(() => result.current.retry())
    await until(({ members, statesFailed }) => {
        expect(statesFailed).toBe(false)
        expect(members[0]?.state).toBe('active')
    })
})

test('a state that the server does not know does not start reads with no end', async () => {
    const users = session.auth.admin.users.bind(session.auth.admin)
    const read = vi.spyOn(session.auth.admin, 'users').mockImplementation(async page => {
        const answer = await users(page)
        return { ...answer, users: answer.users.slice(1) }
    })
    const { until } = renderMembers()
    await until(({ members }) => {
        expect(members.some(({ state }) => state === null)).toBe(true)
        expect(members.some(({ state }) => state !== null)).toBe(true)
    })
    // The first read, and one more for the member with no state
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    // Each change then costs one read, and one more when only the member with no state is left. A read for each answer
    // would make many more before the changes come back.
    for (const calls of [4, 6]) {
        const { id, send } = newInvite()
        await until(
            ({ members }) =>
                expect(members.find(member => member.id === id)?.state).toBe('invited'),
            send
        )
        await waitFor(() => expect(read).toHaveBeenCalledTimes(calls))
    }
})
