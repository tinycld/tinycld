import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(() => localStorage.clear())

/** A new start of the app: each module begins again, nobody is signed in, and the storage of the device stays. */
async function startApp() {
    vi.resetModules()
    const { setActiveServer } = await import('@tinycld/core/lib/servers')
    const { currentSession } = await import('@tinycld/core/lib/session')
    const { asyncStorage, create, persist } = await import('@tinycld/core/lib/store')
    const { resetOnUserChange } = await import('@tinycld/core/lib/store-reset')
    setActiveServer(server.url)
    onTestFinished(() => setActiveServer(null))
    return {
        signIn: (email: string) => currentSession()?.signIn(email, PASSWORD),
        /** What the module of a store does at its import. */
        loadDraftStore() {
            const useDraft = create<{ text: string }>()(
                persist(() => ({ text: '' }), { name: 'draft_test', storage: asyncStorage })
            )
            resetOnUserChange(useDraft)
            return useDraft
        },
    }
}

/** The owner leaves a draft, and the app closes with no sign-out. */
async function leaveDraft() {
    const app = await startApp()
    await app.signIn(OWNER)
    app.loadDraftStore().setState({ text: 'of the owner' })
}

test('the next user does not get a saved draft, with a store that loads before the sign-in', async () => {
    await leaveDraft()
    const app = await startApp()
    const useDraft = app.loadDraftStore()
    await app.signIn(MEMBER)
    expect(useDraft.getState()).toEqual({ text: '' })
    expect(localStorage.getItem('draft_test')).not.toContain('of the owner')
})

test('the next user does not get a saved draft, with a store that loads after the sign-in', async () => {
    await leaveDraft()
    const app = await startApp()
    await app.signIn(MEMBER)
    expect(app.loadDraftStore().getState()).toEqual({ text: '' })
    expect(localStorage.getItem('draft_test')).not.toContain('of the owner')
})

test('the same user gets the saved draft back, in both orders', async () => {
    await leaveDraft()
    const before = await startApp()
    const useDraft = before.loadDraftStore()
    await before.signIn(OWNER)
    expect(useDraft.getState().text).toBe('of the owner')

    const after = await startApp()
    await after.signIn(OWNER)
    expect(after.loadDraftStore().getState().text).toBe('of the owner')
})
