// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { PublicShareLayout } from '@tinycld/core/client/components/public-share/PublicShareLayout'
import {
    PublicShareError,
    type PublicShareMetadata,
} from '@tinycld/core/client/components/public-share/types'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { log } from '@tinycld/core/client/lib/logger'
import { useShareSession } from '@tinycld/core/client/lib/share-session'
import { getShareToken } from '@tinycld/core/client/lib/share-token'
import type { PublicConfig } from '@tinycld/core/shared/internal/lib/public-config'
import { One } from 'one'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// `tests/e2e/public-share.spec.ts` has the page in a browser. Here is what takes minutes and hours, and what a browser shows
// too fast to see.

// React puts a rendered <title> into the head
vi.mock('one', async importOriginal => ({
    ...(await importOriginal<object>()),
    Head: ({ children }: { children?: ReactNode }) => children,
}))

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const A = 'A'.repeat(64)
const B = 'B'.repeat(64)

const CONFIG: PublicConfig = {
    product: 'tinycld',
    sentryDsn: null,
    environment: 'test',
    privacyUrl: null,
    sourceUrl: null,
    org: { name: null, logoUrl: null, logoCrop: null },
}

/** The server: what each link opens, and what the page asked. */
let shared: Partial<PublicShareMetadata>
let refusal: number | null
let asked: { path: string; token: string }[]
/** An error that `fetchMetadata` of the page makes itself. */
let ownRefusal: PublicShareError | null

const nameOf = (token: string) => `Sunset ${token[0]}.png`

function answer(url: string, init: RequestInit = {}): Response {
    const { pathname } = new URL(url, 'https://x.test')
    if (pathname === '/api/core/public-config') return Response.json(CONFIG)
    const session = new Headers(init.headers).get('X-Share-Token')
    const token = session?.replace('session ', '') ?? JSON.parse(String(init.body)).token
    asked.push({ path: pathname, token })
    if (refusal !== null) {
        return Response.json({ error: { code: 'refused', message: 'No.' } }, { status: refusal })
    }
    const name = nameOf(token)
    if (session === null) {
        const visitor = { visitorId: 'anon_1', displayName: 'Anon Otter', role: 'viewer' }
        return Response.json({ sessionToken: `session ${token}`, ...visitor, target: 'p', name })
    }
    return Response.json({
        name,
        mimeType: 'image/png',
        size: 5,
        fileUrl: `/file/${token[0]}/${asked.length}`,
        fileUrlEndsAt: Date.now() + 10 * MINUTE,
        ...shared,
    })
}

let visibility: DocumentVisibilityState

beforeEach(() => {
    vi.useFakeTimers()
    shared = {}
    refusal = null
    asked = []
    ownRefusal = null
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => answer(url, init))
})

afterEach(() => {
    cleanup()
    publicQueryClient.clear()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const METRICS = {
    frame: { x: 0, y: 0, width: 1024, height: 768 },
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
}

const inApp = (token: string) =>
    h(One.UI.SafeArea.Provider, { initialMetrics: METRICS }, h(Page, { token }))

function Page({ token }: { token: string }) {
    const { request } = useShareSession({ address: '/api/widgets/share/open', token })
    return h(PublicShareLayout, {
        queryKey: ['widgets.share', token],
        fetchMetadata: async () => {
            if (ownRefusal !== null) throw ownRefusal
            return (await request('/api/widgets/share/photo')).json()
        },
        fetchDownloadUrl: async () => '/file',
    })
}

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

async function show(token = A) {
    const view = render(inApp(token))
    await wait()
    const { container } = view
    const media = () => container.querySelector('video')
    return {
        ...view,
        open: (next: string) => view.rerender(inApp(next)),
        picture: () => container.querySelector('img')?.getAttribute('src'),
        headings: () =>
            [...container.querySelectorAll('[role=heading], h1')].map(
                ({ textContent }) => textContent
            ),
        media,
        /** happy-dom plays nothing, so the test gives the state of the element. */
        fail: async (state: object) => {
            const video = media()
            if (video === null) throw new Error('no video')
            for (const [name, value] of Object.entries(state)) {
                Object.defineProperty(video, name, { value, writable: true, configurable: true })
            }
            await act(async () => void fireEvent.error(video))
        },
    }
}

/** What the tab does when the person goes to another one and comes back. */
async function look(state: DocumentVisibilityState) {
    visibility = state
    await act(async () => void window.dispatchEvent(new Event('visibilitychange')))
    await wait()
}

const reads = () => asked.filter(({ path }) => path.endsWith('/photo')).length

test('another link in the same page never shows the file of the first one', async () => {
    const { open, picture, headings } = await show(A)
    expect(picture()).toContain('/file/A/')
    open(B)
    await wait()
    expect(picture()).toContain('/file/B/')
    // The answer of this link is still in the memory, so the page has no loading state between the two
    open(A)
    expect(headings()).toEqual([nameOf(A)])
    expect(picture()).toContain('/file/A/')
    await wait()
    expect(picture()).toContain('/file/A/')
})

test('asks for a new address a minute before the end of the old one', async () => {
    const { picture } = await show()
    const first = picture()
    await wait(8.9 * MINUTE)
    expect(reads()).toBe(1)
    await wait(0.2 * MINUTE)
    expect(reads()).toBe(2)
    // The picture is loaded. A new address would load it again
    expect(picture()).toBe(first)
})

test('at the end of the link, the file goes from the screen and from the memory', async () => {
    shared = { expiresAt: Date.now() + 5 * MINUTE }
    const { picture, headings } = await show()
    await wait(4.9 * MINUTE)
    expect(picture()).toContain('/file/A/')
    refusal = 410
    await wait(0.2 * MINUTE)
    expect(headings()).toEqual(['Link not available'])
    expect(picture()).toBeUndefined()
    const memory = JSON.stringify(
        publicQueryClient
            .getQueryCache()
            .getAll()
            .map(({ state }) => state.data)
    )
    expect(memory).not.toMatch(/Sunset|session A/)
    expect(getShareToken()).toBeNull()
})

test.each<DocumentVisibilityState>([
    'visible',
    'hidden',
])('a video that plays goes on after each pause of an hour (the page was %s)', async state => {
    shared = { mimeType: 'video/webm' }
    const { media, fail } = await show()
    const played = { length: 1, start: () => 0, end: () => 60 }
    for (let pause = 1; pause <= 4; pause++) {
        const old = media()?.getAttribute('src')
        await look(state)
        await wait(HOUR)
        await look('visible')
        expect(media()?.getAttribute('src')).toBe(old)
        await fail({ currentTime: 12 * pause, paused: false, readyState: 2, played })
        await wait()
        const video = media()
        if (video === null) throw new Error('the video is gone')
        expect(video.getAttribute('src')).not.toBe(old)
        const play = vi.spyOn(video, 'play').mockResolvedValue()
        fireEvent.loadedMetadata(video)
        expect(video.currentTime).toBe(12 * pause)
        expect(play).toHaveBeenCalledTimes(1)
    }
})

test('a file that never loads keeps its card when the page gets a new address', async () => {
    shared = { mimeType: 'video/webm' }
    const { media, fail, getByText } = await show()
    await fail({})
    await wait()
    await fail({})
    await wait()
    expect(media()).toBeNull()
    const before = reads()
    await wait(30 * MINUTE)
    expect(reads()).toBeGreaterThan(before)
    expect(media()).toBeNull()
    fireEvent.click(getByText('Try again'))
    await wait()
    expect(media()).not.toBeNull()
})

// The page reads its link again at a focus and after 9 minutes, so a new address can be there before the failure
describe.each([
    ['never loads', false],
    ['loads its length and does not play', true],
])('a file that %s has two loads, and then the card', (_, hasLength) => {
    test.each<[string, number, boolean]>([
        ['at once', 0, false],
        ['after 61 s', 61_000, false],
        ['after 8 minutes', 8 * MINUTE, false],
        ['after 10 minutes', 10 * MINUTE, false],
        ['after 10 s and a focus', 10_000, true],
    ])('%s', async (_, ms, hasFocus) => {
        shared = { mimeType: 'video/webm' }
        const { media, fail } = await show()
        let loads = 0
        for (let video = media(); video !== null && loads < 10; video = media()) {
            loads += 1
            if (hasLength) fireEvent.loadedMetadata(video)
            await wait(ms)
            if (hasFocus) await look('visible')
            await fail({ currentTime: 0, paused: true, readyState: hasLength ? 1 : 0 })
            await wait()
        }
        expect(loads).toBe(2)
    })
})

test('a page that refuses the link with an error of its own leaves a warning with no secret', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    ownRefusal = new PublicShareError(410, `the page knows that ${A} is closed`)
    const { headings } = await show()
    expect(headings()).toEqual(['Link not available'])
    expect(warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(warn.mock.calls)).not.toContain(A)
})

test.each([404, 410])('a refusal %s of the server leaves no warning', async status => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    // The first answer that the page gets is the refusal of the session
    refusal = status
    await show(A)
    refusal = null
    await show(B)
    refusal = status
    await wait(9.1 * MINUTE)
    expect(warn).not.toHaveBeenCalled()
})

test('while it loads, the page has a title and one heading', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    const { headings } = await show()
    expect(headings()).toEqual(['Shared file'])
    expect(document.title).toContain('Shared file')
})

test('a failed read changes the text of an element that was there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = await show()
    const notice = container.querySelector('[role=status]')
    expect(notice?.textContent).toBe('')
    refusal = 500
    await wait(9.1 * MINUTE)
    expect(container.querySelector('[role=status]')).toBe(notice)
    expect(notice?.textContent).toContain('could not be asked')
})
