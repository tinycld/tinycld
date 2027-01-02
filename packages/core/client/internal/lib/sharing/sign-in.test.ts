import { memoryStorage } from '@ferrobase/client/auth'
import { signInFromShare } from '@tinycld/core/client/internal/lib/sharing/sign-in'
import { openSession, type Session } from '@tinycld/core/client/lib/session'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const SIGN_OUT = '/api/auth/sign-out'
const VERIFY = '/api/widgets/share/verify'

const answerOf = (user: string) => ({
    accessToken: `access-${user}`,
    expiresAt: Date.now() + 600_000,
    user: { id: user, role: 'guest', name: user, email: `${user}@example.com` },
    session: { id: `session-${user}` },
})

let sent: { url: string; init: RequestInit }[]
let route: () => Response
let servers = 0
let session: Session

beforeEach(() => {
    sent = []
    route = () => Response.json(answerOf('guest1'))
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        const address = String(url)
        sent.push({ url: address, init })
        if (address.endsWith(SIGN_OUT)) return new Response(null, { status: 204 })
        if (address.endsWith('/api/auth/sign-in')) return Response.json(answerOf('member1'))
        return route()
    })
    // A server for each test: a sign-in leaves the id of its user in the store of the server
    servers += 1
    session = openSession({ url: `https://s${servers}.example.com`, storage: memoryStorage() })
})

afterEach(async () => {
    await session.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

const ask = () => fetch(`${session.url}${VERIFY}`)
const signIn = () => signInFromShare(session, ask)
const paths = () => sent.map(({ url }) => new URL(url).pathname)
const signOuts = () => sent.filter(({ url }) => url.endsWith(SIGN_OUT))

const errorOf = (work: Promise<unknown>) =>
    work.then(
        () => {
            throw new Error('It did not fail')
        },
        (error: Error & { code?: string }) => error
    )

test('signs in with the answer of the route', async () => {
    await signIn()
    expect(session.auth.state).toBe('signedIn')
    expect(session.auth.user?.id).toBe('guest1')
    expect(paths()).toEqual([VERIFY])
})

test('asks nothing while a user is signed in, who stays', async () => {
    await session.signIn('member1', 'secret')
    sent = []
    expect((await errorOf(signIn())).code).toBe('already_signed_in')
    expect(sent).toEqual([])
    expect(session.auth.user?.id).toBe('member1')
})

test('asks nothing while the app does not know the user of this device', async () => {
    vi.spyOn(session.auth, 'start').mockResolvedValue()
    vi.spyOn(session.auth, 'state', 'get').mockReturnValue('unknown')
    expect((await errorOf(signIn())).name).toBe('ServerUnreachableError')
    expect(sent).toEqual([])
})

test('passes a refusal on, and signs nobody in or out', async () => {
    const refusal = new Error('wrong code')
    const work = signInFromShare(session, () => Promise.reject(refusal))
    expect(await errorOf(work)).toBe(refusal)
    expect(session.auth.state).toBe('signedOut')
    expect(sent).toEqual([])
})

test.each([
    ['no JSON', () => new Response('<html>'), undefined],
    ['another shape', () => Response.json({ accessToken: 'access-x', name: 'secret' }), 'access-x'],
])('ends the session of an answer with %s', async (_case, answer, token) => {
    route = answer
    const error = await errorOf(signIn())
    expect(error.message).toBe('The sign-in did not work. Try again.')
    expect(session.auth.state).toBe('signedOut')
    const [{ init }] = signOuts()
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(new Headers(init.headers).get('Authorization')).toBe(token ? `Bearer ${token}` : null)
})

test('ends the session of a good answer that the app could not keep', async () => {
    vi.spyOn(session.auth, 'adoptSession').mockRejectedValue(new Error('the store failed'))
    route = () => Response.json({ ...answerOf('guest1'), refreshToken: 'refresh-1' })
    await errorOf(signIn())
    const [{ init }] = signOuts()
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access-guest1')
    expect(JSON.parse(String(init.body))).toEqual({ refreshToken: 'refresh-1' })
})
