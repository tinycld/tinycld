// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { PublicShareError } from '@tinycld/core/client/components/public-share/types'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { useShareSession } from '@tinycld/core/client/lib/share-session'
import { getShareToken, shareTokenHeaders } from '@tinycld/core/client/lib/share-token'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const OPEN = '/api/widgets/share/open'
const PHOTO = '/api/widgets/share/photo'
const token = 'L'.repeat(64)

/** What the browser sent, and the answer of the server for each path. */
let sent: { url: string; init: RequestInit }[]
let answers: {
    open: () => Response | Promise<Response>
    photo: (session: string | null) => Response
}
let opened: number

const refusal = (status: number, code: string) =>
    Response.json({ error: { code, message: 'No.' } }, { status })

const newSession = () => {
    opened += 1
    return Response.json({
        sessionToken: `session-${opened}`,
        visitorId: 'anon_1',
        displayName: 'Anon Quiet Otter',
        role: 'viewer',
        target: 'photo-1',
        name: 'Sunset',
    })
}

beforeEach(() => {
    sent = []
    opened = 0
    answers = { open: newSession, photo: () => Response.json({ name: 'Sunset' }) }
    publicQueryClient.clear()
    localStorage.clear()
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        sent.push({ url, init })
        if (url.endsWith(OPEN)) return answers.open()
        return answers.photo(new Headers(init.headers).get('X-Share-Token'))
    })
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const show = (link = token) => renderHook(() => useShareSession({ address: OPEN, token: link }))
const openings = () => sent.filter(({ url }) => url.endsWith(OPEN))
const bodyOf = ({ init }: { init: RequestInit }) => JSON.parse(String(init.body))

async function showOpen(link?: string) {
    const view = show(link)
    await waitFor(() => expect(view.result.current.session).not.toBeNull())
    return view
}

test('sends the token in the body only, with no sign-in, and keeps the id of the visitor', async () => {
    const { result, unmount } = await showOpen()
    expect(result.current.session).toMatchObject({ sessionToken: 'session-1', name: 'Sunset' })
    const [{ url, init }] = sent
    expect(url).not.toContain(token)
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' })
    expect(bodyOf(sent[0])).toEqual({ token })

    unmount()
    publicQueryClient.clear()
    await showOpen()
    expect(bodyOf(sent[1])).toEqual({ token, visitorId: 'anon_1' })
    expect(JSON.stringify(localStorage)).not.toMatch(/session-|LLL/)
})

test('two parts of a page share one session', async () => {
    const first = await showOpen()
    const second = await showOpen()
    expect(second.result.current.session).toEqual(first.result.current.session)
    expect(openings()).toHaveLength(1)
})

test('a closed link is asked one time, and is no error in the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    answers.open = () => refusal(410, 'link_gone')
    const { result, unmount } = show()
    await waitFor(() => expect(result.current.error).toBeInstanceOf(PublicShareError))
    expect(result.current.error).toMatchObject({ status: 410 })
    unmount()
    const again = show()
    expect(again.result.current.error).toMatchObject({ status: 410 })
    await expect(again.result.current.request(PHOTO)).rejects.toMatchObject({ status: 410 })
    expect(sent).toHaveLength(1)
    expect(logged).not.toHaveBeenCalled()
})

test('a failure of the server is no closed link, and a new mount does not ask again by itself', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    answers.open = () => refusal(500, 'internal')
    const { result, unmount } = show()
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.error).not.toBeInstanceOf(PublicShareError)
    expect(logged).toHaveBeenCalledTimes(1)
    unmount()
    show()
    await act(async () => {})
    expect(sent).toHaveLength(1)
})

test('a request has the session, and waits for it', async () => {
    const { result } = show()
    const response = await act(() => result.current.request(PHOTO))
    expect(await response.json()).toEqual({ name: 'Sunset' })
    expect(sent.map(({ url }) => new URL(url).pathname)).toEqual([OPEN, PHOTO])
    expect(new Headers(sent[1].init.headers).get('X-Share-Token')).toBe('session-1')
})

test('a refused session is made new one time, also for two requests together', async () => {
    const { result } = await showOpen()
    answers.photo = session =>
        session === 'session-1' ? refusal(401, 'invalid_token') : Response.json({ name: 'Sunset' })
    await act(() => Promise.all([result.current.request(PHOTO), result.current.request(PHOTO)]))
    expect(openings()).toHaveLength(2)
    await waitFor(() => expect(result.current.session?.sessionToken).toBe('session-2'))
})

test('a server that refuses each session gives an error, and no loop', async () => {
    const { result } = await showOpen()
    answers.photo = () => refusal(401, 'invalid_token')
    await act(() => expect(result.current.request(PHOTO)).rejects.toThrow('No.'))
    expect(sent.map(({ url }) => new URL(url).pathname)).toEqual([OPEN, PHOTO, OPEN, PHOTO])
})

test('a link that closes during the new session is a closed link', async () => {
    const { result } = await showOpen()
    answers.photo = () => refusal(401, 'invalid_token')
    answers.open = () => refusal(404, 'link_not_found')
    await act(() => expect(result.current.request(PHOTO)).rejects.toMatchObject({ status: 404 }))
    await waitFor(() => expect(result.current.session).toBeNull())
    expect(result.current.error).toMatchObject({ status: 404 })
})

test('a request goes only to the server of the app', async () => {
    const { result } = await showOpen()
    await act(() => expect(result.current.request('@other.test/')).rejects.toThrow('start with'))
    expect(sent).toHaveLength(1)
})

test('the token for the other requests stays until the last part of the page goes away', async () => {
    const first = await showOpen()
    const second = await showOpen()
    expect(shareTokenHeaders()).toEqual({ 'X-Share-Token': 'session-1' })
    second.unmount()
    expect(getShareToken()).toBe('session-1')
    first.unmount()
    expect(shareTokenHeaders()).toBeUndefined()
})

test('of two links, the last one that opened has the token, and then the first one again', async () => {
    const first = await showOpen()
    const second = await showOpen('M'.repeat(64))
    expect(getShareToken()).toBe('session-2')
    second.unmount()
    expect(getShareToken()).toBe('session-1')
    first.unmount()
    expect(getShareToken()).toBeNull()
})

test('a page that waited below another one does not take the place of its token', async () => {
    let answerFirst = (_: Response) => {}
    answers.open = () =>
        new Promise<Response>(resolve => {
            answerFirst = resolve
        })
    const first = show()
    await waitFor(() => expect(openings()).toHaveLength(1))
    answers.open = newSession
    const second = await showOpen('M'.repeat(64))
    expect(getShareToken()).toBe('session-1')
    await act(async () => answerFirst(newSession()))
    await waitFor(() => expect(first.result.current.session?.sessionToken).toBe('session-2'))
    expect(getShareToken()).toBe('session-1')
    second.unmount()
    expect(getShareToken()).toBe('session-2')
})

test('a page that has no session yet does not send the one of the page below it', async () => {
    await showOpen()
    answers.open = () => new Promise<Response>(() => {})
    const second = show('M'.repeat(64))
    await waitFor(() => expect(openings()).toHaveLength(2))
    expect(shareTokenHeaders()).toBeUndefined()
    second.unmount()
    expect(getShareToken()).toBe('session-1')
})

test.each([
    ['that is not enabled', { token: 'M'.repeat(64), enabled: false }],
    ['with no token of a link', { token: '' }],
])('a part %s does not hide the token of the page', async (_, options) => {
    await showOpen()
    const part = renderHook(() => useShareSession({ address: OPEN, ...options }))
    expect(getShareToken()).toBe('session-1')
    part.unmount()
    expect(getShareToken()).toBe('session-1')
})

test('a part takes the last place when it is enabled, and gives it back after', async () => {
    await showOpen()
    const { result, rerender } = renderHook(
        (enabled: boolean) => useShareSession({ address: OPEN, token: 'M'.repeat(64), enabled }),
        { initialProps: false }
    )
    rerender(true)
    await waitFor(() => expect(result.current.session).not.toBeNull())
    expect(getShareToken()).toBe('session-2')
    rerender(false)
    expect(getShareToken()).toBe('session-1')
})

test('a session gets a new token after 6 hours, long before its end', async () => {
    vi.useFakeTimers()
    const { result } = show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getShareToken()).toBe('session-1')
    const HOUR = 60 * 60_000
    await act(() => vi.advanceTimersByTimeAsync(5.9 * HOUR))
    expect(openings()).toHaveLength(1)
    await act(() => vi.advanceTimersByTimeAsync(0.2 * HOUR))
    expect(openings()).toHaveLength(2)
    expect(result.current.session?.sessionToken).toBe('session-2')
    expect(getShareToken()).toBe('session-2')
})

test.each([
    'https://evil.example.com/api/widgets/share/verify',
    '//evil.example.com/verify',
    '/api/other/share/verify',
    '/api/widgets/share/../../auth/sign-out',
    '/api/widgets/share/%2e%2e/verify',
    '/api/widgets/share/verify?to=1',
])('signInByLink sends nothing to %s', async path => {
    const { result } = await showOpen()
    sent = []
    await expect(result.current.signInByLink(path, {})).rejects.toThrow('below the address')
    expect(sent).toEqual([])
})

test.each([
    ['/api/open', '/api/auth/sign-in'],
    ['/api/open', '/api/widgets/share/verify'],
    ['/api/auth/open', '/api/auth/sign-in'],
])('signInByLink needs the routes of a package beside %s', async (address, path) => {
    const { result } = renderHook(() => useShareSession({ address, token, enabled: false }))
    await expect(result.current.signInByLink(path, {})).rejects.toThrow('below the address')
    expect(sent).toEqual([])
})

test('signInByLink sends the session of the link and lets the browser take the cookie', async () => {
    const { result } = await showOpen()
    sent = []
    answers.photo = () =>
        Response.json({
            accessToken: 'access',
            expiresAt: Date.now() + 600_000,
            user: { id: 'guest1', role: 'guest', name: 'Guest', email: 'guest@example.com' },
            session: { id: 'session-of-guest' },
        })
    await act(() => result.current.signInByLink('/api/widgets/share/verify', { code: '123' }))
    const [{ url, init }] = sent
    expect(url).toMatch(/\/api\/widgets\/share\/verify$/)
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(new Headers(init.headers).get('X-Share-Token')).toBe('session-1')
    expect(bodyOf(sent[0])).toEqual({ code: '123' })
    expect(sent).toHaveLength(1)
})
