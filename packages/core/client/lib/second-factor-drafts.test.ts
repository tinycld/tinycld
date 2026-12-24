// What the device keeps while a sign-in waits for its second factor. The drafts of the editor and a store with saved
// fields follow the user in two ways, so each test looks at both.
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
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
/** Each code works one time. */
const recoveryCodes = new Map<string, string[]>()

async function addSecondFactor(email: string) {
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await auth.signIn(email, PASSWORD)
    const { secret } = await auth.startMfaEnrol()
    const confirmed = await auth.confirmMfaEnrol(totpCode(secret))
    recoveryCodes.set(email, [...confirmed.recoveryCodes])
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

beforeEach(() => {
    localStorage.clear()
    keyStore.tokens.clear()
    keyStore.isLocked = false
})

/** A new start of the app, or another tab: each module begins again, and what the device stores stays. */
async function startApp() {
    vi.resetModules()
    const { setActiveServer } = await import('@tinycld/core/client/lib/servers')
    const { currentSession } = await import('@tinycld/core/client/lib/session')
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
            const recoveryCode = recoveryCodes.get(email)?.pop() ?? ''
            await session().runSignIn(auth => auth.verifyMfa({ recoveryCode }))
            expect(session().auth.state).toBe('signedIn')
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

/** The owner leaves texts, the app closes with no sign-out, and the key store gives no token at the next start. */
async function startWithLockedKeyStore() {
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
})
