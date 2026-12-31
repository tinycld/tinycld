import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

// The tokens of the device. As the key store of a phone, they stay when the modules begin again.
const tokens = vi.hoisted(() => new Map<string, string | null>())

vi.mock('@tinycld/core/client/internal/lib/token-storage', () => ({
    tokenStorage: {
        get: async (key: string) => tokens.get(key) ?? null,
        set: async (key: string, value: string | null) => void tokens.set(key, value),
    },
}))

beforeEach(() => {
    localStorage.clear()
    tokens.clear()
})

/** A new start of the app: each module begins again, and the storage of the device stays, with the session. */
async function startApp() {
    vi.resetModules()
    const { setActiveServer } = await import('@tinycld/core/client/lib/servers')
    const { currentSession } = await import('@tinycld/core/client/lib/session')
    const { asyncStorage, create, persist } = await import('@tinycld/core/client/lib/store')
    const { resetOnUserChange } = await import('@tinycld/core/client/lib/store-reset')
    setActiveServer(server.url)
    onTestFinished(() => setActiveServer(null))
    return {
        session: currentSession,
        close: () => setActiveServer(null),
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
    // Its modules live on in the test, and must not follow the session any more. That is a change of the user for them,
    // so what they saved goes back after it.
    const saved = { ...localStorage }
    app.close()
    localStorage.clear()
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value)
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

test('a change of the user stops each upload that runs', async () => {
    const app = await startApp()
    await app.signIn(OWNER)
    const { useFileUploads } = await import(
        '@tinycld/core/client/internal/lib/forms/file-uploads-store'
    )
    const cancel = vi.fn()
    const upload = { phase: 'uploading' as const, part: 0, cancel, picked: [], sent: new Map() }
    useFileUploads.getState().start('a/record/field', upload)
    await app.signOut()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(useFileUploads.getState().uploads).toEqual({})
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

test('a start with no answer from the server keeps the draft and its owner', async () => {
    await leaveDraft()
    const owner = savedOwner()
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('no network'))
    onTestFinished(() => network.mockRestore())
    const app = await startApp()
    const useDraft = app.loadDraftStore()
    await untilPasses(() => expect(app.session()?.problem).toBe('unreachable'))
    expect(useDraft.getState().text).toBe('of the owner')
    expect(owner).toContain(server.url)
    expect(savedOwner()).toBe(owner)
})

/** The server ends each session of the owner, while the app is closed. */
async function endSessions() {
    const other = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await other.signIn(OWNER, PASSWORD)
    expect(await (await other.signOutAll()).server).toEqual({ serverEnded: true, error: null })
}

test('a session that the server ended while the app was closed leaves nothing, with a store that loads before the answer', async () => {
    await leaveDraft()
    await endSessions()
    const app = await startApp()
    const useDraft = app.loadDraftStore()
    expect(useDraft.getState().text).toBe('of the owner')
    await untilPasses(() => expect(app.session()?.auth.state).toBe('signedOut'))
    expect(useDraft.getState()).toEqual({ text: '' })
    expect(localStorage.getItem('draft_test')).not.toContain('of the owner')
    expect(savedOwner()).toBeNull()
})

test('a session that the server ended while the app was closed leaves nothing, with a store that loads after the answer', async () => {
    await leaveDraft()
    await endSessions()
    const app = await startApp()
    await untilPasses(() => expect(app.session()?.auth.state).toBe('signedOut'))
    expect(app.loadDraftStore().getState()).toEqual({ text: '' })
    expect(localStorage.getItem('draft_test')).not.toContain('of the owner')
    expect(savedOwner()).toBeNull()
})

test('an ended session takes nothing from the user of another server', async () => {
    await leaveDraft()
    await endSessions()
    // The start of its address is the same
    const owner = `${server.url}0 the user of the other server`
    localStorage.setItem('draft_test.owner', owner)
    const app = await startApp()
    const useDraft = app.loadDraftStore()
    await untilPasses(() => expect(app.session()?.auth.state).toBe('signedOut'))
    expect(useDraft.getState().text).toBe('of the owner')
    expect(savedOwner()).toBe(owner)
})

test('a sign-out leaves the owner that another tab saved after its sign-in', async () => {
    const app = await startApp()
    await app.signIn(OWNER)
    app.loadDraftStore()
    const owner = `${server.url} the user of the other tab`
    localStorage.setItem('draft_test.owner', owner)
    await app.signOut()
    expect(savedOwner()).toBe(owner)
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

// The server can refuse the version of the app (close 4005): the same user then gets a new `Db`
test('a new connection of the same user keeps the draft', async () => {
    const app = await startApp()
    const { currentDb, reopenStaleDb } = await import('@tinycld/core/client/lib/data')
    await app.signIn(OWNER)
    const useDraft = app.loadDraftStore()
    useDraft.setState({ text: 'of the owner' })
    const refused = currentDb()
    if (refused === null) throw new Error('a signed-in user has no Db')
    await untilPasses(() => expect(refused.connection.status()).toBe('open'))
    const stale = vi.spyOn(refused.connection, 'status').mockReturnValue('stale')
    onTestFinished(() => stale.mockRestore())
    reopenStaleDb()
    await untilPasses(() => expect(currentDb()).not.toBe(refused))
    expect(useDraft.getState().text).toBe('of the owner')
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
