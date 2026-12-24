import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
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
    const { setActiveServer } = await import('@tinycld/core/client/lib/servers')
    const { currentSession } = await import('@tinycld/core/client/lib/session')
    const { asyncStorage, create, persist } = await import('@tinycld/core/client/lib/store')
    const { resetOnUserChange } = await import('@tinycld/core/client/lib/store-reset')
    setActiveServer(server.url)
    onTestFinished(() => setActiveServer(null))
    return {
        signIn: (email: string) => currentSession()?.signIn(email, PASSWORD),
        signOut: () => currentSession()?.auth.signOut(),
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

test('a saved draft with no known owner goes to nobody', async () => {
    await leaveDraft()
    localStorage.removeItem('draft_test.owner')
    const app = await startApp()
    const useDraft = app.loadDraftStore()
    await app.signIn(OWNER)
    expect(useDraft.getState()).toEqual({ text: '' })
})

const savedOwner = () => localStorage.getItem('draft_test.owner')

test('a sign-out leaves nothing of the user on the device, and the next sign-in saves its owner', async () => {
    const app = await startApp()
    await app.signIn(OWNER)
    const useDraft = app.loadDraftStore()
    useDraft.setState({ text: 'of the owner' })
    expect(savedOwner()).toContain(server.url)
    await app.signOut()
    expect(savedOwner()).toBeNull()
    expect(useDraft.getState()).toEqual({ text: '' })
    await app.signIn(MEMBER)
    expect(savedOwner()).toContain(server.url)
})

// Such as a start with no answer from the server yet
test('a start with nobody signed in keeps the draft and its owner', async () => {
    await leaveDraft()
    const owner = savedOwner()
    const app = await startApp()
    expect(app.loadDraftStore().getState().text).toBe('of the owner')
    expect(owner).not.toBeNull()
    expect(savedOwner()).toBe(owner)
})

test('a sign-out leaves the owner that another tab saved after its sign-in', async () => {
    const app = await startApp()
    await app.signIn(OWNER)
    app.loadDraftStore()
    localStorage.setItem('draft_test.owner', 'the user of the other tab')
    await app.signOut()
    expect(savedOwner()).toBe('the user of the other tab')
})

test('a failed write of the owner stops neither the import nor the later resets', async () => {
    const app = await startApp()
    await app.signIn(OWNER)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const save = Storage.prototype.setItem
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage,
        key,
        value
    ) {
        if (key === 'draft_test.owner') throw new Error('The quota has been exceeded.')
        save.call(this, key, value)
    })
    onTestFinished(() => {
        full.mockRestore()
        logged.mockRestore()
    })
    const useDraft = app.loadDraftStore()
    expect(logged).toHaveBeenCalledWith('[core.store-reset.owner]', expect.any(Error))
    useDraft.setState({ text: 'of the owner' })
    await app.signIn(MEMBER)
    expect(useDraft.getState()).toEqual({ text: '' })
    // Not the id of an earlier user, who would get what this one saves
    expect(localStorage.getItem('draft_test.owner')).toBeNull()
})

test('a store whose saved state comes later is an error in the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const { create, persist } = await import('@tinycld/core/client/lib/store')
    const { resetOnUserChange } = await import('@tinycld/core/client/lib/store-reset')
    const storage = { getItem: async () => null, setItem: () => {}, removeItem: () => {} }
    const useLate = create<{ text: string }>()(
        persist(() => ({ text: '' }), { name: 'late_test', storage })
    )
    resetOnUserChange(useLate)
    expect(logged).toHaveBeenCalledWith('[core.store-reset]', expect.any(Error), {
        name: 'late_test',
    })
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
