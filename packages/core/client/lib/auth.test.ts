import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { inspect } from 'node:util'
import { FerrobaseError } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { type AuthUser, type LoginResult, signInStep, useAuth } from '@tinycld/core/client/lib/auth'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, type SessionProblem } from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const EMAIL = 'user@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

interface Seen {
    user: AuthUser | null
    isLoggedIn: boolean
    isInitializing: boolean
    problem: SessionProblem | null
    login: (email: string, password: string) => Promise<LoginResult>
    logout: () => void
}

/** All that a console shows of `value`. `JSON.stringify` gives `{}` for an error, so it would hide a secret in one. */
const allText = (value: unknown) =>
    inspect(value, { depth: null, maxArrayLength: null, maxStringLength: null, showHidden: true })

/** One render of a component that calls the hook. */
function render(read: () => Seen): Seen {
    const seen: Seen[] = []
    renderToString(
        createElement(() => {
            seen.push(read())
            return null
        })
    )
    return seen[0]
}

const anyone = () => render(() => useAuth({ throwIfAnon: false }))
const user = () => render(() => useAuth())

beforeEach(async () => {
    await currentSession()?.auth.signOut()
    setActiveServer(null)
})

test('with no server, nobody is signed in and nothing loads', async () => {
    expect(anyone()).toMatchObject({ user: null, isLoggedIn: false, isInitializing: false })
    expect(await anyone().login(EMAIL, PASSWORD)).toEqual({ error: 'Choose a server first.' })
})

// Callers read `user.id` for their queries. An empty id there matches rows with an empty relation.
test('the hook throws when nobody is signed in, unless the caller also works with no user', async () => {
    setActiveServer(server.url)
    expect(user).toThrow('Authentication required')
    await currentSession()?.auth.start()
    expect(user).toThrow('Authentication required')
    expect(anyone().user).toBeNull()
})

test('a sign-in gives the user, and a sign-out takes it away', async () => {
    setActiveServer(server.url)
    expect(await anyone().login(EMAIL, PASSWORD)).toEqual({ error: null })
    const signedIn = user()
    expect(signedIn).toMatchObject({ isLoggedIn: true, isInitializing: false })
    expect(signedIn.user).toEqual({
        id: currentSession()?.auth.user?.id,
        name: 'Test User',
        email: EMAIL,
        role: 'owner',
    })

    signedIn.logout()
    // The form must not show while the sign-out runs: a sign-in would be dropped
    expect(anyone()).toMatchObject({ user: null, isLoggedIn: false, isInitializing: true })
    await untilPasses(() => expect(anyone().isInitializing).toBe(false))
    expect(user).toThrow('Authentication required')
})

test('the last user does not open the app before the server answers, and the app tells that it waits', async () => {
    const waiting: Socket[] = []
    const silent = createServer(request => waiting.push(request.socket))
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve))
    onTestFinished(() => {
        setActiveServer(null)
        silent.closeAllConnections()
        silent.close()
    })
    const url = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`
    const hash = createHash('sha256').update(url).digest('hex').slice(0, 16)
    localStorage.setItem(`ferrobase.user.${hash}`, 'the-last-user')

    setActiveServer(url)
    await untilPasses(() => expect(waiting).toHaveLength(1))
    expect(currentSession()?.auth.lastUserId).toBe('the-last-user')
    const starting = { user: null, isLoggedIn: false, isInitializing: true }
    expect(anyone()).toMatchObject({ ...starting, problem: null })

    // Ferrobase sends a request that lost its answer one time more
    waiting[0]?.destroy()
    await untilPasses(() => expect(waiting).toHaveLength(2))
    waiting[1]?.destroy()
    await untilPasses(() => expect(anyone().problem).toBe('unreachable'))
    expect(anyone()).toMatchObject(starting)
})

test('a key store that fails leaves the sign-in form open, and a sign-in tells the reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => {
        vi.restoreAllMocks()
        setActiveServer(null)
    })
    const locked = async () => {
        throw new Error('the device is locked')
    }
    vi.spyOn(tokenStorage, 'get').mockImplementation(locked)
    const write = vi.spyOn(tokenStorage, 'set').mockImplementation(locked)
    // Another name of the same server, so that it has no `Auth` yet
    const url = server.url.replace('127.0.0.1', 'localhost')
    setActiveServer(url)
    await untilPasses(() => expect(anyone().problem).toBe('storage'))
    expect(anyone()).toMatchObject({ user: null, isLoggedIn: false, isInitializing: false })

    const { error } = await anyone().login(EMAIL, PASSWORD)
    expect(error).toContain('This device could not save the sign-in')
    write.mockRestore()
    expect(await anyone().login(EMAIL, PASSWORD)).toEqual({ error: null })
    expect(anyone()).toMatchObject({ isLoggedIn: true, problem: null })
})

test('a wrong password and a server that is gone give a text and no user', async () => {
    setActiveServer(server.url)
    const { error } = await anyone().login(EMAIL, 'Wrong1234567!')
    expect(error).toContain('Failed to authenticate')
    expect(anyone().user).toBeNull()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setActiveServer('http://127.0.0.1:1')
    const gone = await anyone().login(EMAIL, PASSWORD)
    expect(gone.error).toContain('The server did not answer')
    expect(allText(warn.mock.calls)).not.toContain(PASSWORD)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
})

test('a sign-in that a sign-out ends has no message for the user, and the log gets only codes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())
    setActiveServer(server.url)
    const signIn = anyone().login(EMAIL, PASSWORD)
    anyone().logout()
    await expect(signIn).rejects.toMatchObject({ code: 'signed_out' })
    expect(warn).not.toHaveBeenCalled()

    const refused = new FerrobaseError('some_rule', `the server wrote ${EMAIL}`)
    await expect(signInStep(() => Promise.reject(refused))).rejects.toThrow('The server wrote')
    expect(warn.mock.calls).toEqual([
        ['[core.auth.sign-in]', 'a step of the sign-in failed', { code: 'some_rule' }],
    ])
})

test('a failure of the database of the server is not told as one of the device', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())
    setActiveServer(server.url)
    const textOf = (message: string) => {
        const failure = new FerrobaseError('storage', message)
        return signInStep(() => Promise.reject(failure)).catch((error: Error) => error.message)
    }
    expect(await textOf('the user cannot be deleted: disk I/O error')).toBe(
        'The server could not read or save its data. Try again later.'
    )
})

// `isOfDevice` knows the error by the start of its text. This fails when a new Ferrobase writes another text
test('a store of the device that does not answer is told as a failure of the device', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())
    setActiveServer(server.url)
    const never = () => new Promise<never>(() => {})
    const authWith = (hanging: object) =>
        createAuth({
            url: server.url,
            storage: { ...memoryStorage(), ...hanging },
            plainStorage: memoryStorage(),
            storageTimeoutMs: 20,
        })
    const ofDevice = {
        code: 'storage',
        message: expect.stringContaining('This device could not save the sign-in'),
    }
    const read = signInStep(() => authWith({ get: never }).start())
    await expect(read).rejects.toMatchObject(ofDevice)
    const write = signInStep(() => authWith({ set: never }).signIn(EMAIL, PASSWORD))
    await expect(write).rejects.toMatchObject(ofDevice)
})

test('the text of a package that refuses a delete reaches the caller, and it is no failure in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => warn.mockRestore())
    setActiveServer(server.url)
    const text = `Give the key of the ${'very '.repeat(50)}old cupboard to another person first.`
    const detail = { package: 'widgets', reason: 'only_key', message: text }
    const refused = new FerrobaseError('offboard_refused', 'text of the server', undefined, {
        detail,
    })
    await expect(signInStep(() => Promise.reject(refused))).rejects.toMatchObject({
        code: 'offboard_refused',
        message: text,
    })
    const old = new FerrobaseError('offboard_refused', 'text of the server')
    await expect(signInStep(() => Promise.reject(old))).rejects.toThrow('Text of the server')
    expect(warn).not.toHaveBeenCalled()
})

test('the user is the same object after a new token, so the app does not render again', async () => {
    setActiveServer(server.url)
    await anyone().login(EMAIL, PASSWORD)
    const before = user().user
    const { auth } = currentSession() ?? {}
    // The access token lives ten minutes. The clock of this process, not of the server, tells the client that it ends.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 9.5 * 60_000)
    const view = auth?.user
    await auth?.accessToken()
    vi.restoreAllMocks()
    expect(auth?.user).not.toBe(view)
    expect(user().user).toBe(before)
})

test('the tokens go to the token store only, not to a plain store or a log', async () => {
    const lines: unknown[] = []
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(console, level).mockImplementation((...values) => void lines.push(values))
    }
    const kept = vi.spyOn(tokenStorage, 'set')
    setActiveServer(server.url)
    await anyone().login(EMAIL, PASSWORD)
    const accessToken = await currentSession()?.auth.accessToken()
    const refreshToken = kept.mock.calls.at(-1)?.[1]
    expect(accessToken).toBeTruthy()
    expect(refreshToken).toBeTruthy()

    const plain = Object.keys(localStorage).map(key => localStorage.getItem(key))
    expect(plain.length).toBeGreaterThan(0)
    const readable = allText([plain, lines])
    expect(readable).not.toContain(accessToken)
    expect(readable).not.toContain(refreshToken)
    expect(allText(kept.mock.calls)).not.toContain(accessToken)
    vi.restoreAllMocks()
})
