import { useDeleteAccount } from '@tinycld/core/client/internal/components/settings/account-access/use-delete-account'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { currentDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

// `account-access.spec.ts` has the texts and the sign-out. It has one server.

let first: TestServer
let second: TestServer

beforeAll(async () => {
    ;[first, second] = await Promise.all([startCoreServer(), startCoreServer()])
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all([first?.stop(), second?.stop()])
})

/** The hook, on the present connection. The user needs no proof. */
function deleteAccount(): () => Promise<void> {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    const found: (() => Promise<void>)[] = []
    const Screen = () => {
        found.push(useDeleteAccount(run => run()))
        return null
    }
    renderToString(createElement(DbProvider, { db }, createElement(Screen)))
    return found[0]
}

test('after a lost answer and a change of the server, the form of the other server has no notice', async () => {
    setActiveServer(second.url)
    await vi.waitFor(() => expect(currentSession()?.auth.state).toBe('signedOut'))
    setActiveServer(first.url)
    await currentSession()?.signIn('collaborator@tinycld.org', 'TestUser1234!')
    const press = deleteAccount()

    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
        String(input).startsWith(first.url)
            ? Promise.reject(new TypeError('Failed to fetch'))
            : realFetch(input, init)
    )
    // The failed request writes a line in the log
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => {
        vi.unstubAllGlobals()
        warn.mockRestore()
    })
    await expect(press()).rejects.toThrow('it is not known if your account is deleted')

    setActiveServer(second.url)
    expect(currentSession()?.auth.state).toBe('signedOut')
    expect(useSignInNoticeStore.getState().notice).toBeNull()
})
