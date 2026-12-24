// What the device keeps while a sign-in waits for its second factor, and when a session is renewed. The drafts of the
// editor and a store with saved fields follow the user in two ways, so the tests look at both.
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { totpCode } from '../../../../tests/e2e/harness/totp'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const TEXT = 'of the owner'

let server: TestServer
/** A session of each user that no app has, and the codes that are left. Each code works one time. */
const helpers = new Map<string, { auth: Auth; codes: string[] }>()

async function nextCode(email: string) {
    const helper = helpers.get(email)
    if (helper === undefined) throw new Error('the user has no second factor')
    if (helper.codes.length === 0) helper.codes = await helper.auth.newRecoveryCodes()
    return helper.codes.pop() ?? ''
}

async function addSecondFactor(email: string) {
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await auth.signIn(email, PASSWORD)
    const { secret } = await auth.startMfaEnrol()
    const confirmed = await auth.confirmMfaEnrol(totpCode(secret))
    helpers.set(email, { auth, codes: [...confirmed.recoveryCodes] })
}

beforeAll(async () => {
    server = await startCoreServer()
    await Promise.all([addSecondFactor(OWNER), addSecondFactor(MEMBER)])
})

afterAll(() => server?.stop())

// The key store of a phone. It stays when the modules begin again, and it can refuse to give a token.
const keyStore = vi.hoisted(() => ({ tokens: new Map<string, string | null>(), isLocked: false }))

vi.mock('@tinycld/core/client/internal/lib/token-storage', () => ({
    tokenStorage: {
        get: async (key: string) => {
            if (keyStore.isLocked) throw new Error('the key store is locked')
            return keyStore.tokens.get(key) ?? null
        },
        set: async (key: string, value: string | null) => void keyStore.tokens.set(key, value),
    },
}))

// The phone also has its own way to renew a session
vi.mock(
    '@tinycld/core/client/internal/lib/session-fetch',
    () => import('@tinycld/core/client/internal/lib/session-fetch.native')
)

beforeEach(() => {
    localStorage.clear()
    keyStore.tokens.clear()
    keyStore.isLocked = false
})

/** A new start of the app, or another tab: each module begins again, and what the device stores stays. */
async function startApp() {
    vi.resetModules()
    const { addServer, MAX_SAVED_SERVERS, setActiveServer } = await import(
        '@tinycld/core/client/lib/servers'
    )
    const { currentSession, forgetServer, signOutOf } = await import(
        '@tinycld/core/client/lib/session'
    )
    const { asyncStorage, create, persist } = await import('@tinycld/core/client/lib/store')
    const { resetOnUserChange } = await import('@tinycld/core/client/lib/store-reset')
    const { deviceDrafts, draftOwnerNow } = await import(
        '@tinycld/core/client/internal/lib/editor/warm/device-drafts'
    )
    const useLastPage = create<{ text: string }>()(
        persist(() => ({ text: '' }), { name: 'last_page_test', storage: asyncStorage })
    )
    resetOnUserChange(useLastPage)
    setActiveServer(server.url)
    onTestFinished(() => setActiveServer(null))
    const session = () => {
        const now = currentSession()
        if (now === null) throw new Error('no server is active')
        return now
    }
    return {
        session,
        useLastPage,
        close: () => setActiveServer(null),
        async startSignIn(email: string) {
            await session().signIn(email, PASSWORD)
            expect(session().auth.state).toBe('pending')
        },
        async finishSignIn(email: string) {
            const recoveryCode = await nextCode(email)
            await session().runSignIn(auth => auth.verifyMfa({ recoveryCode }))
            expect(session().auth.state).toBe('signedIn')
        },
        /**
         * The person is too slow: the server ends the step, and the client learns it with the next code. For the server,
         * a step that it never had is the same.
         */
        async letStepExpire() {
            const send = globalThis.fetch
            const network = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
                if (!String(input).endsWith('/mfa/verify')) return send(input, init)
                const body = { ...JSON.parse(String(init?.body)), pending: 'forgotten' }
                return send(input, { ...init, body: JSON.stringify(body) })
            })
            const late = session().runSignIn(auth => auth.verifyMfa({ code: '123456' }))
            await expect(late).rejects.toMatchObject({ code: 'pending_expired' })
            network.mockRestore()
            expect(session().auth.state).toBe('signedOut')
        },
        /** Also what "Back to sign in" does. */
        signOut: () => signOutOf(session().auth),
        forgetServer: () => forgetServer(server.url),
        fillServerList() {
            addServer(server.url)
            // Another one on the screen, because the list never drops the active one
            setActiveServer('https://other.example.com')
            for (let i = 1; i <= MAX_SAVED_SERVERS; i += 1) addServer(`https://s${i}.example.com`)
        },
        leaveTexts() {
            useLastPage.setState({ text: TEXT })
            const owner = draftOwnerNow()
            if (owner === null) throw new Error('nobody is signed in')
            const isStored = deviceDrafts.write(owner, {
                kind: 'text',
                surfaceId: 'a surface',
                id: 'an edit',
                html: TEXT,
                text: null,
                began: { value: '', written: null },
                at: Date.now(),
                isOlder: false,
            })
            expect(isStored).toBe(true)
        },
    }
}

/** The keys of the device that have a text of the owner: one of the drafts, and one of the store. */
const keysWithText = () =>
    Object.keys(localStorage).filter(key => localStorage.getItem(key)?.includes(TEXT))

/** The owner leaves texts, and the app closes with no sign-out. */
async function closeWithTexts() {
    const before = await startApp()
    await before.startSignIn(OWNER)
    await before.finishSignIn(OWNER)
    before.leaveTexts()
    // The modules of the closed app live on in the test. The end of the server is a change of the user for them, so
    // what they saved goes back after it.
    const saved = { ...localStorage }
    before.close()
    localStorage.clear()
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value)
    expect(keysWithText()).toHaveLength(2)
}

/** The key store gives no token at the start after `closeWithTexts`. */
async function startWithLockedKeyStore() {
    await closeWithTexts()
    keyStore.isLocked = true
    const app = await startApp()
    // The sign-in form shows now
    await untilPasses(() => expect(app.session().problem).toBe('storage'))
    return app
}

test('the same user keeps the texts through a second factor, after a failure of the key store', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    expect(keysWithText()).toHaveLength(2)
    await app.finishSignIn(OWNER)
    expect(keysWithText()).toHaveLength(2)
    expect(app.useLastPage.getState().text).toBe(TEXT)
})

test('another user who completes the second factor gets nothing of the user before', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(MEMBER)
    await app.finishSignIn(MEMBER)
    expect(keysWithText()).toEqual([])
    expect(app.useLastPage.getState().text).toBe('')
})

test('a second tab that waits for a second factor takes nothing from the user of the first tab', async () => {
    // Its sign-in form is open before the first tab has a user
    const second = await startApp()
    await untilPasses(() => expect(second.session().auth.state).toBe('signedOut'))
    const first = await startApp()
    await first.startSignIn(OWNER)
    await first.finishSignIn(OWNER)
    first.leaveTexts()

    await second.startSignIn(MEMBER)
    expect(keysWithText()).toHaveLength(2)
    expect(first.useLastPage.getState().text).toBe(TEXT)
    expect(first.session().auth.state).toBe('signedIn')

    // A real sign-out counts, also while the other tab still waits
    await first.signOut()
    expect(second.session().auth.state).toBe('pending')
    expect(keysWithText()).toEqual([])
})

test('a second factor that expires keeps the texts for the same user', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    await app.letStepExpire()
    expect(keysWithText()).toHaveLength(2)
    await app.startSignIn(OWNER)
    await app.finishSignIn(OWNER)
    expect(keysWithText()).toHaveLength(2)
    expect(app.useLastPage.getState().text).toBe(TEXT)
})

test('after a second factor that expires, another user gets nothing of the user before', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    await app.letStepExpire()
    await app.startSignIn(MEMBER)
    await app.finishSignIn(MEMBER)
    expect(keysWithText()).toEqual([])
    expect(app.useLastPage.getState().text).toBe('')
})

test('"Back to sign in" in the second factor keeps the texts for the same user', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    await app.signOut()
    expect(keysWithText()).toHaveLength(2)
    await app.startSignIn(OWNER)
    await app.finishSignIn(OWNER)
    expect(keysWithText()).toHaveLength(2)
})

test('a sign-out after a completed second factor leaves nothing, also after one that expired', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    await app.letStepExpire()
    await app.startSignIn(OWNER)
    await app.finishSignIn(OWNER)
    await app.signOut()
    expect(keysWithText()).toEqual([])
})

test('a server that the user removes leaves nothing, during a second factor and after it expired', async () => {
    const waiting = await startWithLockedKeyStore()
    await waiting.startSignIn(OWNER)
    await waiting.forgetServer()
    expect(keysWithText()).toEqual([])

    keyStore.isLocked = false
    const expired = await startWithLockedKeyStore()
    await expired.startSignIn(OWNER)
    await expired.letStepExpire()
    await expired.forgetServer()
    expect(keysWithText()).toEqual([])
})

test('a server that a full list drops leaves nothing after a second factor that expired', async () => {
    const app = await startWithLockedKeyStore()
    await app.startSignIn(OWNER)
    await app.letStepExpire()
    app.fillServerList()
    await untilPasses(() => expect(keysWithText()).toEqual([]))
})

/** As with an invite of another user: the owner is signed in, has a draft, and does not sign out before it. */
async function startOtherUserBesideOwner() {
    const app = await startApp()
    await app.startSignIn(OWNER)
    await app.finishSignIn(OWNER)
    app.leaveTexts()
    await app.startSignIn(MEMBER)
    // The session of the owner lives on until the other user is signed in. A store goes back with the data of the user
    expect(keysWithText()).toHaveLength(1)
    return app
}

test('"Back to sign in" ends the session of the user before, and leaves nothing of that user', async () => {
    const app = await startOtherUserBesideOwner()
    await app.signOut()
    expect(app.session().auth.state).toBe('signedOut')
    expect(keysWithText()).toEqual([])
})

test('the second factor of another user expires: the user before keeps the draft until the server goes', async () => {
    const app = await startOtherUserBesideOwner()
    await app.letStepExpire()
    expect(keysWithText()).toHaveLength(1)
    app.fillServerList()
    await untilPasses(() => expect(keysWithText()).toEqual([]))
    await untilPasses(() => expect([...keyStore.tokens.values()].filter(Boolean)).toEqual([]))
})

test('another user who signs in beside the user before gets nothing of that user', async () => {
    const app = await startOtherUserBesideOwner()
    await app.finishSignIn(MEMBER)
    expect(keysWithText()).toEqual([])
})

/** The server takes the next renewal, and its answer does not come. The value counts all renewals. */
function loseNextRenewal() {
    const send = globalThis.fetch
    const renewals = { sent: 0 }
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const response = await send(input, init)
        if (!String(input).endsWith('/api/auth/refresh')) return response
        renewals.sent += 1
        if (renewals.sent > 1) return response
        expect(response.ok).toBe(true)
        throw new TypeError('the answer is lost')
    })
    onTestFinished(() => network.mockRestore())
    return renewals
}

test('a start whose renewal is sent again keeps the texts', async () => {
    await closeWithTexts()
    const renewals = loseNextRenewal()
    const app = await startApp()
    await untilPasses(() => expect(app.session().auth.state).toBe('signedIn'))
    expect(renewals.sent).toBeGreaterThan(1)
    expect(keysWithText()).toHaveLength(2)
    expect(app.useLastPage.getState().text).toBe(TEXT)
})

test('a renewal that is sent again in an open app keeps the texts', async () => {
    const app = await startApp()
    await app.startSignIn(OWNER)
    await app.finishSignIn(OWNER)
    app.leaveTexts()
    const renewals = loseNextRenewal()
    // The access token is too old for the client, and the server takes the renewal
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 24 * 60 * 60 * 1_000 })
    onTestFinished(() => void vi.useRealTimers())
    expect(await app.session().auth.accessToken()).not.toBeNull()
    expect(renewals.sent).toBeGreaterThan(1)
    expect(app.session().auth.state).toBe('signedIn')
    expect(keysWithText()).toHaveLength(2)
})

test('a renewal that says the session is over leaves nothing', async () => {
    await closeWithTexts()
    const helper = helpers.get(OWNER)
    if (helper === undefined) throw new Error('the owner has no second factor')
    const sessions = await helper.auth.listSessions()
    for (const { id } of sessions) {
        if (id !== helper.auth.session?.id) await helper.auth.endSession(id)
    }
    const app = await startApp()
    await untilPasses(() => expect(app.session().auth.state).toBe('signedOut'))
    expect(keysWithText()).toEqual([])
})
