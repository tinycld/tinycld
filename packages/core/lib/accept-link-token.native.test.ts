import { beforeEach, expect, test, vi } from 'vitest'

const TOKEN = 'the-token-of-the-link'
const SERVER = 'https://cloud.example.com'
const INVITE = `tinycld://a/accept-invite?server=${encodeURIComponent(SERVER)}`

type UrlListener = (event: { url: string }) => void

let listeners: UrlListener[] = []

/** A new start of the app. The result is the `Linking` that One reads. Node cannot load the one of React Native. */
async function startApp(initialUrl: string | null) {
    listeners = []
    const Linking = {
        getInitialURL: async () => initialUrl,
        addEventListener: (_type: 'url', listener: UrlListener) => listeners.push(listener),
    }
    vi.resetModules()
    vi.doMock('react-native', () => ({ Linking }))
    const { acceptLinkToken } = await import('@tinycld/core/lib/accept-link-token.native')
    const { keptLink } = await import('@tinycld/core/lib/link-token')
    acceptLinkToken()
    return { Linking, keptLink }
}

beforeEach(() => localStorage.clear())

test('the link that starts the app gives its token to its own page only, and One gets it without the token', async () => {
    const { Linking, keptLink } = await startApp(`${INVITE}#token=${TOKEN}`)
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(keptLink('/a/accept-invite')).toEqual({
        page: '/a/accept-invite',
        token: TOKEN,
        server: SERVER,
    })
    expect(keptLink('/a/reset-password')).toBeNull()
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN)
})

test('a link that opens the running app takes the place of the last one', async () => {
    const { Linking, keptLink } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    const seen: string[] = []
    Linking.addEventListener('url', ({ url }) => seen.push(url))
    for (const listener of listeners) {
        listener({ url: `${SERVER}/a/reset-password#token=second` })
    }
    expect(seen).toEqual([`${SERVER}/a/reset-password`])
    expect(keptLink('/a/reset-password')).toMatchObject({ token: 'second', server: SERVER })
    expect(keptLink('/a/accept-invite')).toBeNull()
})

test('a second read of the first link does not bring back a token that was used', async () => {
    const { Linking } = await startApp(`${INVITE}#token=${TOKEN}`)
    const links = await import('@tinycld/core/lib/link-token')
    await Linking.getInitialURL()
    links.forgetLinkToken()
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(links.keptLink('/a/accept-invite')).toBeNull()
})

test.each([
    ['tinycld://a/accept-invite', null],
    ['tinycld:///a/accept-invite', null],
    ['tinycld://a/accept-invite?server=http%3A%2F%2F127.0.0.1%3A4200', 'http://127.0.0.1:4200'],
    ['HTTPS://Cloud.Example.com:8443/a/accept-invite/', 'https://cloud.example.com:8443'],
])('the server of the link %s', async (url, server) => {
    const { Linking, keptLink } = await startApp(`${url}#token=${TOKEN}`)
    expect(await Linking.getInitialURL()).toBe(url)
    expect(keptLink('/a/accept-invite')).toEqual({ page: '/a/accept-invite', token: TOKEN, server })
})

// Without the refusal, the link would open on the current server, which would then get the password
test.each([
    ['tinycld://a/accept-invite?server=http%3A%2F%2Fevil.example.com', 'needs https'],
    ['tinycld://a/accept-invite?server=http%3A%2F%2F192.168.1.5', 'needs https'],
    ['tinycld://a/accept-invite?server=', 'not a server address'],
    ['http://evil.example.com/a/accept-invite', 'needs https'],
])('the link %s names a server that the app refuses', async (url, reason) => {
    const { Linking, keptLink } = await startApp(`${url}#token=${TOKEN}`)
    expect(await Linking.getInitialURL()).toBe(url)
    expect(keptLink('/a/accept-invite')).toMatchObject({
        server: null,
        refusal: expect.stringContaining(reason),
    })
})

test.each([
    null,
    'tinycld://',
    'tinycld://a/settings#token=x',
    `${SERVER}/a/accept-invite`,
    SERVER,
])('the link %s stays as it is, and no token comes from it', async url => {
    const { Linking, keptLink } = await startApp(url)
    expect(await Linking.getInitialURL()).toBe(url)
    expect(keptLink('/a/accept-invite')).toBeNull()
})
