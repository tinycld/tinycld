import { connect } from '@ferrobase/client'
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import { signOutEverywhere } from '@tinycld/core/client/internal/components/settings/security/sign-out-everywhere'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import { remove, rows } from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

const EMAIL = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const ENDED = 'You are signed out on each device.'
const NOT_ENDED =
    'This device is signed out. The other devices can still be signed in, because the server did not answer. Sign in and try again.'

let server: TestServer
/** Of the app. */
let own: Auth
let other: Auth

const notice = () => useSignInNoticeStore.getState().notice

async function signInElsewhere(): Promise<Auth> {
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await auth.signIn(EMAIL, PASSWORD)
    return auth
}

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
})
afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

beforeEach(async () => {
    const session = currentSession()
    if (session === null) throw new Error('no server')
    await session.signIn(EMAIL, PASSWORD)
    own = session.auth
    other = await signInElsewhere()
    useSignInNoticeStore.getState().clear()
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

/** `answer` takes the place of the server for the sign-out on each device. */
function answerSignOut(answer: (send: () => Promise<Response>) => Promise<Response>) {
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
        const send = () => realFetch(input, init)
        return String(input).endsWith('/sign-out-all') ? answer(send) : send()
    })
    // A failure writes a line in the log
    vi.spyOn(console, 'warn').mockImplementation(() => {})
}

const json = (value: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
})

// Each fact of the text in the dialog
test('it ends each session and the push messages, and an app password continues to work', async () => {
    await other.push.registerDevice({
        platform: 'android',
        environment: 'production',
        bundle: 'org.example.app',
        token: 'a-lost-phone',
    })
    expect(await other.push.devices()).toHaveLength(1)
    const made = await other.fetch('/api/auth/app-passwords', json({ name: 'A mail app' }))
    expect(made.status).toBe(200)
    const { id } = await made.json()

    await signOutEverywhere(own)
    expect(own.state).toBe('signedOut')
    expect(notice()).toBe(ENDED)
    await expect(other.listSessions()).rejects.toMatchObject({ code: 'session_ended' })
    const later = await signInElsewhere()
    expect(await later.push.devices()).toEqual([])
    // No package of core takes an app password, so this reads its row: a password that is revoked has none
    const connection = connect({ url: syncUrl(server), auth: later })
    onTestFinished(() => connection.close())
    const client = { id: later.user?.id ?? '', connection }
    const ids = async () => (await rows(client, 'app_passwords')).map(row => row.id)
    expect(await ids()).toEqual([id])
    await remove(client, 'app_passwords', id)
    expect(await ids()).toEqual([])
})

const isOtherSignedIn = () =>
    other.listSessions().then(
        () => true,
        () => false
    )

test('a normal sign-out at the same time does not take its place', async () => {
    const everywhere = signOutEverywhere(own)
    await Promise.all([everywhere, signOutOf(own)])
    expect(notice()).toBe(ENDED)
    expect(await isOtherSignedIn()).toBe(false)
})

// The normal one can end the session on the server first, and the app then has no token for this one
test('after the start of a normal sign-out, it never says more than the server did', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await Promise.all([signOutOf(own), signOutEverywhere(own)])
    expect(notice()).toBe((await isOtherSignedIn()) ? NOT_ENDED : ENDED)
})

test('the steps before a sign-out run, and only then the user is signed out', async () => {
    const steps: string[] = []
    const stop = own.onSignOut(() => {
        steps.push(`step while ${own.state}`)
    })
    await signOutEverywhere(own)
    stop()
    expect([...steps, own.state]).toEqual(['step while signingOut', 'signedOut'])
})

test.each([
    ['did not get the request', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
        'refused it',
        () =>
            Promise.resolve(
                Response.json({ error: { code: 'storage', message: 'x' } }, { status: 500 })
            ),
    ],
])('it does not say that it worked when the server %s', async (_, answer) => {
    answerSignOut(answer)
    await signOutEverywhere(own)
    expect(own.state).toBe('signedOut')
    expect(notice()).toBe(NOT_ENDED)
    // It is true: the other device is still signed in
    await expect(other.listSessions()).resolves.not.toHaveLength(0)
})

test('it says nothing before the server answers', async () => {
    const answered = Promise.withResolvers<void>()
    answerSignOut(async send => {
        await answered.promise
        return send()
    })
    const done = signOutEverywhere(own)
    await vi.waitFor(() => expect(own.state).toBe('signedOut'))
    expect(notice()).toBeNull()
    answered.resolve()
    await done
    expect(notice()).toBe(ENDED)
})

// Nobody reads it then, and the next sign-out would show it
test('it says nothing when the user is signed in again before the answer', async () => {
    const answered = Promise.withResolvers<void>()
    answerSignOut(async () => {
        await answered.promise
        throw new TypeError('Failed to fetch')
    })
    const done = signOutEverywhere(own)
    await vi.waitFor(() => expect(own.state).toBe('signedOut'))
    await currentSession()?.signIn(EMAIL, PASSWORD)
    answered.resolve()
    await done
    expect(notice()).toBeNull()
})
