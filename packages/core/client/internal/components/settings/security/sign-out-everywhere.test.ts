import { connect, FerrobaseError } from '@ferrobase/client'
import { type Auth, createAuth, memoryStorage, type ServerSignOut } from '@ferrobase/client/auth'
import { signOutEverywhere } from '@tinycld/core/client/internal/components/settings/security/sign-out-everywhere'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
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
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

const EMAIL = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const OTHER_EMAIL = 'user@tinycld.org'
const WAITING =
    'This device is signed out. The server did not confirm yet that the other devices are signed out.'
const ENDED = 'You are signed out on each device.'
const NOT_ENDED =
    'This device is signed out. The other devices can still be signed in, because the server did not confirm it. Sign in and try again.'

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

// Each sign-out renews first, so the server can get the two requests in each order. The normal one first ends the session,
// and the sign-out on each device then has none: the app says so (the next test). Here the order is the other one
test('a normal sign-out at the same time does not take its place', async () => {
    const answered = Promise.withResolvers<void>()
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        if (String(input).endsWith('/sign-out')) await answered.promise
        const answer = await realFetch(input, init)
        if (String(input).endsWith('/sign-out-all')) answered.resolve()
        return answer
    })
    // The normal one is refused then
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const everywhere = signOutEverywhere(own)
    await Promise.all([everywhere, signOutOf(own)])
    expect(notice()).toBe(ENDED)
    expect(await isOtherSignedIn()).toBe(false)
})

// The normal one took the token of the app, and the server ends the session before it gives a new one. Each sign-out
// renews first, so only the renewal of the second one waits
test('after a normal sign-out that the server did first, it says that the others can still be signed in', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const normal = Promise.withResolvers<void>()
    const realFetch = globalThis.fetch
    let renewals = 0
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        if (String(input).endsWith('/refresh') && ++renewals > 1) await normal.promise
        return realFetch(input, init)
    })
    const signedOut = signOutOf(own)
    const everywhere = signOutEverywhere(own)
    expect(await (await signedOut).isEnded).toBe(true)
    normal.resolve()
    await everywhere
    expect(notice()).toBe(NOT_ENDED)
    expect(await isOtherSignedIn()).toBe(true)
})

// The refresh token is gone from the store then, so the app has nothing to ask the server with
test('after a normal sign-out that is complete, it says that the others can still be signed in', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await (await signOutOf(own)).isEnded).toBe(true)
    expect(own.state).toBe('signedOut')
    await signOutEverywhere(own)
    expect(notice()).toBe(NOT_ENDED)
    expect(await isOtherSignedIn()).toBe(true)
})

test('it says the same when only this device completed the normal sign-out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const answered = Promise.withResolvers<void>()
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        if (String(input).endsWith('/sign-out')) await answered.promise
        return realFetch(input, init)
    })
    const { isEnded } = await signOutOf(own)
    expect(own.state).toBe('signedOut')
    await signOutEverywhere(own)
    expect(notice()).toBe(NOT_ENDED)
    expect(await isOtherSignedIn()).toBe(true)
    answered.resolve()
    expect(await isEnded).toBe(true)
    expect(notice()).toBe(NOT_ENDED)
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

// With no live token the app asks for a new one first, so a server that does not answer has two time limits
test('a session with an old token asks for a new one, and then signs out each device', async () => {
    const paths: string[] = []
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
        paths.push(new URL(input).pathname)
        return realFetch(input, init)
    })
    const later = Date.now() + 24 * 60 * 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    const done = signOutEverywhere(own)
    clock.mockRestore()
    await done
    expect(paths).toEqual(['/api/auth/refresh', '/api/auth/sign-out-all'])
    expect(notice()).toBe(ENDED)
    expect(await isOtherSignedIn()).toBe(false)
})

// The tabs of a browser have one cookie, here one token store. The person of this tab must not end the sessions of the
// user who signed in since
test('after another tab signed in as another user, it ends no session of that user', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const otherTab = createAuth({
        url: server.url,
        storage: tokenStorage,
        plainStorage: memoryStorage(),
    })
    await otherTab.signIn(OTHER_EMAIL, PASSWORD)
    // The token in memory of this tab is old by then
    const later = Date.now() + 24 * 60 * 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    const done = signOutEverywhere(own)
    clock.mockRestore()
    await done
    expect(notice()).toBe(NOT_ENDED)
    expect(await otherTab.listSessions()).not.toEqual([])
})

// The app says that it worked only for the exact result of a success
test.each([
    [
        'the error user_changed',
        { serverEnded: false, error: new FerrobaseError('user_changed', 'x') },
    ],
    ['an end with an error', { serverEnded: true, error: new FerrobaseError('user_changed', 'x') }],
    ['a result that the app does not know', { sessionsGone: true }],
    ['a result with another value', { serverEnded: 'yes', error: null }],
])('it does not say that it worked after %s', async (_, result) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const signOutAll = own.signOutAll.bind(own)
    vi.spyOn(own, 'signOutAll').mockImplementation(async () => {
        const { storage, server: answered } = await signOutAll()
        // A request that is late would end the session of the next test
        expect(await answered).toEqual({ serverEnded: true, error: null })
        return { storage, server: Promise.resolve(result as unknown as ServerSignOut) }
    })
    await signOutEverywhere(own)
    expect(notice()).toBe(NOT_ENDED)
})

const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const ended = () => Promise.resolve(Response.json({}))

/** A press whose answer comes later. The user is signed out on this device. */
async function pressWithLateAnswer(result: () => Promise<Response>) {
    const answered = Promise.withResolvers<void>()
    answerSignOut(() => answered.promise.then(result))
    const notices: ErrorNotice[] = []
    onTestFinished(onErrorNotice(heard => notices.push(heard)))
    const done = signOutEverywhere(own)
    await vi.waitFor(() => expect(own.state).toBe('signedOut'))
    const answer = () => {
        answered.resolve()
        return done
    }
    return { notices, answer }
}

/** As the sign-in form does it: after a success it takes its notice away. */
async function signInWithForm(email: string) {
    await currentSession()?.signIn(email, PASSWORD)
    useSignInNoticeStore.getState().clear()
}

const NOT_CONFIRMED = expect.objectContaining({
    title: 'The server did not confirm that your other devices are signed out',
    body: 'Look at Signed-in devices.',
})

test('it says at once that the server did not confirm it yet, and the answer takes its place', async () => {
    const { answer } = await pressWithLateAnswer(ended)
    expect(notice()).toBe(WAITING)
    await answer()
    expect(notice()).toBe(ENDED)
})

test('a user who is signed in again hears in the app that it did not work', async () => {
    const { notices, answer } = await pressWithLateAnswer(lost)
    await signInWithForm(EMAIL)
    await answer()
    expect(notices).toEqual([NOT_CONFIRMED])
    expect(notice()).toBeNull()
})

test('a user who is signed in again hears nothing when it worked', async () => {
    const { notices, answer } = await pressWithLateAnswer(ended)
    await signInWithForm(EMAIL)
    await answer()
    expect(notices).toEqual([])
    expect(notice()).toBeNull()
})

// The form takes its notice away when the sign-in is done, and nobody could read it
test('a failure that comes while the user signs in again is not lost', async () => {
    const { notices, answer } = await pressWithLateAnswer(lost)
    const isAnswered = Promise.withResolvers<void>()
    const signedIn = currentSession()?.runSignIn(async auth => {
        await isAnswered.promise
        return auth.signIn(EMAIL, PASSWORD)
    })
    await answer()
    expect(notices).toEqual([])
    isAnswered.resolve()
    await signedIn
    expect(notices).toEqual([NOT_CONFIRMED])
})

// The later one ended each session, also those that the first one did not
test.each([
    ['before', ['second', 'first']],
    ['after', ['first', 'second']],
])('a failure of the first press says nothing when the second one worked %s it', async (_, order) => {
    const answers = { first: Promise.withResolvers<void>(), second: Promise.withResolvers<void>() }
    const waiting = [answers.first.promise.then(lost), answers.second.promise.then(ended)]
    waiting[0].catch(() => {})
    answerSignOut(() => waiting.shift() ?? expect.fail('a third request'))
    const notices: ErrorNotice[] = []
    onTestFinished(onErrorNotice(heard => notices.push(heard)))

    const first = signOutEverywhere(own)
    await vi.waitFor(() => expect(own.state).toBe('signedOut'))
    await signInWithForm(EMAIL)
    const second = signOutEverywhere(own)
    await vi.waitFor(() => expect(own.state).toBe('signedOut'))
    const presses = { first, second }
    for (const press of order as (keyof typeof presses)[]) {
        answers[press].resolve()
        await presses[press]
    }
    expect(notice()).toBe(ENDED)
    await signInWithForm(EMAIL)
    expect(notices).toEqual([])
})

describe.each([
    ['worked', ended],
    ['did not work', lost],
])('another user, when it %s', (_, result) => {
    test('hears nothing in the app', async () => {
        const { notices, answer } = await pressWithLateAnswer(result)
        await signInWithForm(OTHER_EMAIL)
        await answer()
        expect(notices).toEqual([])
        expect(notice()).toBeNull()
    })

    test('reads nothing on the form after a sign-out', async () => {
        const { notices, answer } = await pressWithLateAnswer(result)
        await signInWithForm(OTHER_EMAIL)
        await signOutOf(own)
        await answer()
        expect(notice()).toBeNull()
        await signInWithForm(OTHER_EMAIL)
        expect(notices).toEqual([])
    })
})
