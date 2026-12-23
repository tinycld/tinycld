// @vitest-environment happy-dom
// On native, because a web page has only the one server that it came from
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { refreshPublicConfig } from '@tinycld/core/client/internal/lib/use-public-config'
import { usePublicLinks } from '@tinycld/core/client/internal/lib/use-public-links'
import { setActiveServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { useOrgInfo } from '@tinycld/core/client/lib/use-org-info'
import type { PublicConfig } from '@tinycld/core/shared/internal/lib/public-config'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// Node cannot load the native files of these packages
vi.mock('one', () => ({ One: { Storage: localStorage } }))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('react-native-keychain', () => ({}))
vi.mock('@ferrobase/client/auth/native', () => ({ secureStorage: () => ({}) }))

const HOME = 'https://home.example.com'
const OTHER = 'https://other.example.com'
const NONE = { name: null, logoUrl: null, logoCrop: null }

let orgs: Record<string, PublicConfig['org']> = {}

const fetched = vi.fn(async (url: string) =>
    Response.json({
        product: 'tinycld',
        sentryDsn: null,
        environment: 'test',
        privacyUrl: 'https://example.com/privacy',
        sourceUrl: null,
        org: orgs[new URL(url).origin],
    } satisfies PublicConfig)
)

beforeEach(() => {
    fetched.mockClear()
    vi.stubGlobal('fetch', fetched)
    publicQueryClient.clear()
    useServersStore.setState({ servers: [], active: null })
    orgs = { [HOME]: { ...NONE, name: 'Acme' }, [OTHER]: { ...NONE, name: 'Harbor Dental' } }
})

afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

/** The hook after the answer of the server. */
async function openOrgInfo() {
    const { result } = renderHook(useOrgInfo)
    expect(result.current).toEqual({ org: null, isPending: true })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    return result
}

test('with no server it asks nothing and does not wait', () => {
    const { result } = renderHook(useOrgInfo)
    expect(result.current).toEqual({ org: null, isPending: false })
    expect(fetched).not.toHaveBeenCalled()
})

test('the logo has the address of the server before its path', async () => {
    orgs[HOME] = { name: 'Acme', logoUrl: '/api/files/f1', logoCrop: '{"x":1,"y":0,"zoom":2}' }
    setActiveServer(HOME)
    expect((await openOrgInfo()).current.org).toEqual({
        name: 'Acme',
        logoUrl: `${HOME}/api/files/f1`,
        logoCrop: '{"x":1,"y":0,"zoom":2}',
    })
})

test.each([
    ['no name and no logo', NONE, null],
    ['a name only', { ...NONE, name: 'Acme' }, { name: 'Acme', logoUrl: null, logoCrop: null }],
    [
        'a logo only',
        { ...NONE, logoUrl: '/api/files/f1' },
        { name: '', logoUrl: `${HOME}/api/files/f1`, logoCrop: null },
    ],
])('a server with %s', async (_, org, expected) => {
    orgs[HOME] = org
    setActiveServer(HOME)
    expect((await openOrgInfo()).current.org).toEqual(expected)
})

test('after a change of the server, the last organization never shows', async () => {
    setActiveServer(HOME)
    const result = await openOrgInfo()
    expect(result.current.org?.name).toBe('Acme')
    act(() => void setActiveServer(OTHER))
    expect(result.current).toEqual({ org: null, isPending: true })
    await waitFor(() => expect(result.current.org?.name).toBe('Harbor Dental'))
})

test('the organization and the links use one request, also after a new mount', async () => {
    setActiveServer(HOME)
    const links = renderHook(usePublicLinks)
    await openOrgInfo()
    expect(links.result.current.privacyUrl).toBe('https://example.com/privacy')
    cleanup()
    const { result } = renderHook(useOrgInfo)
    expect(result.current.org?.name).toBe('Acme')
    expect(fetched).toHaveBeenCalledTimes(1)
})

test('a refresh gives the new name', async () => {
    setActiveServer(HOME)
    const result = await openOrgInfo()
    orgs[HOME] = { ...NONE, name: 'Acme Labs' }
    await act(refreshPublicConfig)
    await waitFor(() => expect(result.current.org?.name).toBe('Acme Labs'))
})
