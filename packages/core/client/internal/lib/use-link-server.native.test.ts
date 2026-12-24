// @vitest-environment happy-dom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import {
    finishLink,
    keepLink,
    keptLink,
    linkInUrl,
    type TokenLink,
} from '@tinycld/core/client/internal/lib/link-token'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { useLinkServer } from '@tinycld/core/client/internal/lib/use-link-server'
import { setActiveServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const { replace } = vi.hoisted(() => ({ replace: vi.fn<(href: string) => void>() }))

// Node cannot load the native files of these packages
vi.mock('one', () => ({
    Link: { resolveHref: (href: string) => href },
    router: { replace },
    One: { Storage: localStorage },
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({ secureStorage: () => ({}) }))

const HOME = 'https://home.example.com'
const OTHER = 'https://other.example.com'

const fetched = vi.fn<(url: string) => Promise<Response>>()

/** A server that answers as TinyCld, when the test lets it. */
function answerLater() {
    let answer = () => {}
    fetched.mockImplementation(
        url =>
            new Promise(resolve => {
                answer = () => {
                    const response = Response.json({ product: 'tinycld' })
                    Object.defineProperty(response, 'url', { value: url })
                    resolve(response)
                }
            })
    )
    return () => answer()
}

function linkTo(server: string): TokenLink {
    const url = `tinycld://a/reset-password?server=${encodeURIComponent(server)}#token=x`
    const link = linkInUrl(url)?.link
    if (!link) throw new Error('no link')
    return link
}

/** The page of the last link. */
function openPage(link: TokenLink) {
    const linkNumber = keepLink(link)
    const client = createQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children)
    const { result, unmount } = renderHook(() => useLinkServer(link, linkNumber), { wrapper })
    return { page: result, unmount }
}

/** Time for a request that must not go out. */
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 50)))

const saved = () => {
    const { servers, active } = useServersStore.getState()
    return { active, servers: servers.map(({ origin }) => origin) }
}

function press(
    { current }: { current: ReturnType<typeof useLinkServer> },
    button: 'open' | 'cancel' = 'open'
) {
    if (current.step !== 'confirm') throw new Error(`the step is ${current.step}`)
    act(() => current[button]())
}

beforeEach(() => {
    replace.mockReset()
    fetched.mockReset()
    fetched.mockRejectedValue(new TypeError('no network'))
    vi.stubGlobal('fetch', fetched)
    useServersStore.setState({ servers: [], active: null })
})

afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

test.each([
    ['a new server', [HOME], HOME],
    ['a new server, with none saved', [], null],
    ['a saved server that is not the current one', [OTHER, HOME], HOME],
])('a link to %s changes nothing and sends nothing before the user agrees', async (_, origins, current) => {
    for (const origin of origins) setActiveServer(origin)
    const before = saved()
    fetched.mockClear()

    const { page } = openPage(linkTo(OTHER))
    await settle()
    expect(saved()).toEqual(before)
    expect(fetched).not.toHaveBeenCalled()
    expect(page.current).toMatchObject({ step: 'confirm', origin: OTHER, current })

    press(page, 'cancel')
    await settle()
    expect(keptLink('/a/reset-password')).toBeNull()
    expect(replace.mock.calls).toEqual([['/']])
    expect(saved()).toEqual(before)
    expect(fetched).not.toHaveBeenCalled()
})

test('a user who leaves the page before the answer stays on the current server', async () => {
    setActiveServer(HOME)
    const answer = answerLater()
    const { page, unmount } = openPage(linkTo(OTHER))
    press(page)
    await waitFor(() => expect(fetched).toHaveBeenCalled())
    unmount()
    answer()
    await settle()
    expect(saved()).toEqual({ active: HOME, servers: [HOME] })
})

test('after the user agrees, the app asks the server and then goes to it', async () => {
    setActiveServer(HOME)
    const answer = answerLater()
    const { page } = openPage(linkTo(OTHER))
    press(page)
    await waitFor(() => expect(page.current.step).toBe('opening'))
    expect(saved().active).toBe(HOME)
    answer()
    await waitFor(() => expect(page.current.step).toBe('ready'))
    expect(saved()).toEqual({ active: OTHER, servers: [HOME, OTHER] })
})

test('a server that does not answer is not saved, and the user can try again', async () => {
    setActiveServer(HOME)
    const { page } = openPage(linkTo(OTHER))
    press(page)
    await waitFor(() => expect(page.current).toMatchObject({ step: 'failed' }))
    expect(saved()).toEqual({ active: HOME, servers: [HOME] })
})

test('an answer that comes after a second link, or after a change of the server, changes nothing', async () => {
    setActiveServer(HOME)
    const answerFirst = answerLater()
    press(openPage(linkTo(OTHER)).page)
    await waitFor(() => expect(fetched).toHaveBeenCalled())
    keepLink({ page: '/a/reset-password', token: 'second', server: null })
    answerFirst()
    await settle()
    expect(saved()).toEqual({ active: HOME, servers: [HOME] })

    fetched.mockClear()
    const answerSecond = answerLater()
    press(openPage(linkTo(OTHER)).page)
    await waitFor(() => expect(fetched).toHaveBeenCalled())
    setActiveServer(null)
    answerSecond()
    await settle()
    expect(saved()).toEqual({ active: null, servers: [HOME] })
})

test('a link to the current server, or to none, opens at once', () => {
    setActiveServer(HOME)
    expect(openPage(linkTo(HOME)).page.current).toEqual({ step: 'ready' })
    const link: TokenLink = { page: '/a/reset-password', token: 'x', server: null }
    expect(openPage(link).page.current).toEqual({ step: 'ready' })
})

// The form would send the password to the current server, which is another one than the link names
test.each([
    ['http://192.168.1.5', 'needs https'],
    ['no server', 'not a server address'],
    ['', 'not a server address'],
])('a link to the unusable server "%s" opens no form', async (server, reason) => {
    setActiveServer(HOME)
    const { page } = openPage(linkTo(server))
    await settle()
    expect(page.current).toMatchObject({ step: 'refused' })
    expect(page.current).toHaveProperty('message', expect.stringContaining(reason))
    expect(fetched).not.toHaveBeenCalled()
})

test('only the page of the last link may forget the token', () => {
    const first = keepLink(linkTo(HOME))
    const second = keepLink(linkTo(OTHER))
    expect(finishLink(first)).toBe(false)
    expect(finishLink(second)).toBe(true)
})
