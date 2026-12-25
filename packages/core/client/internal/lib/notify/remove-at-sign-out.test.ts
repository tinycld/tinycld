import { inspect } from 'node:util'
import {
    REMOVAL_MS,
    removeDevicesBeforeSignOut,
    withDeviceRemoval,
} from '@tinycld/core/client/internal/lib/notify/remove-at-sign-out'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const API = 'https://a.example/api'
const DEVICE = '/push/devices/d1'
const SIGN_OUT = '/auth/sign-out'

let requests: { path: string; init?: RequestInit }[]
let answer: (path: string, init?: RequestInit) => Response | Promise<Response>
const fetchWithRemoval = withDeviceRemoval(async (input, init) => {
    const path = String(input).slice(API.length)
    requests.push({ path, init })
    return answer(path, init)
})

const paths = () => requests.map(({ path }) => path)

/** As `Auth` sends it. */
const signOutInit = (bearer: string | null = 'token') => ({
    method: 'POST',
    headers: {
        'content-type': 'application/json',
        ...(bearer && { authorization: `Bearer ${bearer}` }),
    },
    body: JSON.stringify({ refreshToken: 'r1' }),
})

const removal = vi.fn(async (_origin: string, remove: (id: string) => Promise<void>) =>
    remove('d1')
)
removeDevicesBeforeSignOut(removal)

/** The lines of the log, which must never have a text of an error. */
function watchLog() {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    return logged
}

beforeEach(() => {
    requests = []
    removal.mockClear()
    answer = () => new Response('{}')
})

test('the device goes before the session, with the token of the same request', async () => {
    const init = signOutInit()
    await fetchWithRemoval(API + SIGN_OUT, init)
    expect(paths()).toEqual([DEVICE, SIGN_OUT])
    expect(removal.mock.calls[0][0]).toBe('https://a.example')
    expect(requests[0].init?.method).toBe('DELETE')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer token')
    expect(requests[1].init).toBe(init)
})

test('with no access token only the sign-out goes out, and the refresh token is not used', async () => {
    const init = signOutInit(null)
    await fetchWithRemoval(API + SIGN_OUT, init)
    expect(paths()).toEqual([SIGN_OUT])
    expect(requests[0].init).toBe(init)
})

test('a removal that hangs is cut, and the sign-out then goes out one time', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    watchLog()
    let isCut = false
    answer = (path, init) =>
        path === DEVICE
            ? new Promise((_resolve, reject) => {
                  init?.signal?.addEventListener('abort', () => {
                      isCut = true
                      reject(new DOMException('cut', 'AbortError'))
                  })
              })
            : new Response('{}')
    const signedOut = fetchWithRemoval(API + SIGN_OUT, signOutInit())
    await vi.advanceTimersByTimeAsync(REMOVAL_MS - 1)
    expect(paths()).toEqual([DEVICE])
    await vi.advanceTimersByTimeAsync(1)
    await signedOut
    expect(isCut).toBe(true)
    expect(paths()).toEqual([DEVICE, SIGN_OUT])
})

test.each([
    ['throws', () => Promise.reject(new TypeError('the token abc is wrong'))],
    ['is refused', () => new Response('the token abc is wrong', { status: 401 })],
])('a removal that %s does not stop the sign-out, and its text is not in the log', async (_name, fail) => {
    const logged = watchLog()
    const init = signOutInit()
    const answered = new Response('{"ok":true}', { status: 503 })
    answer = path => (path === DEVICE ? fail() : answered)
    expect(await fetchWithRemoval(API + SIGN_OUT, init)).toBe(answered)
    expect(paths()).toEqual([DEVICE, SIGN_OUT])
    expect(requests[1].init).toBe(init)
    expect(logged).toHaveBeenCalledOnce()
    // `JSON.stringify` leaves out the message of an error
    expect(inspect(logged.mock.calls, { depth: null })).not.toContain('abc')
})

test('a work that throws at once does not stop the sign-out', async () => {
    watchLog()
    removal.mockImplementationOnce(() => {
        throw new Error('broken')
    })
    await fetchWithRemoval(API + SIGN_OUT, signOutInit())
    expect(paths()).toEqual([SIGN_OUT])
})

test('no other request waits or changes', async () => {
    const init = signOutInit()
    const others = ['/auth/sign-out-all', '/x/api/auth/sign-out', '/auth/sign-out?a=1', '/auth/me']
    for (const path of others) await fetchWithRemoval(API + path, init)
    await fetchWithRemoval(API + SIGN_OUT, { ...init, method: 'GET' })
    expect(paths()).toEqual([...others, SIGN_OUT])
    expect(removal).not.toHaveBeenCalled()
})
