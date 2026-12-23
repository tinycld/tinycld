import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const TOKEN = 'the-token-of-the-link'
const SERVER = 'https://cloud.example.com'
const INVITE = `tinycld://a/accept-invite?server=${encodeURIComponent(SERVER)}`

type UrlListener = (event: { url: string }) => void

type StateListener = (state: string) => void

let listeners: UrlListener[] = []
let stateListeners: StateListener[] = []
let appState = 'background'
/** The link that started the activity which is on the screen. */
let startUrl: string | null = null

/** A new start of the app. The result is the `Linking` that One reads. Node cannot load the one of React Native. */
async function startApp(initialUrl: string | null) {
    listeners = []
    startUrl = initialUrl
    const Linking = {
        getInitialURL: async () => startUrl,
        addEventListener: (_type: 'url', listener: UrlListener) => listeners.push(listener),
    }
    vi.resetModules()
    stateListeners = []
    appState = 'background'
    const AppState = {
        get currentState() {
            return appState
        },
        addEventListener: (_type: 'change', listener: StateListener) =>
            stateListeners.push(listener),
    }
    vi.doMock('react-native', () => ({ AppState, Linking }))
    const { acceptLinkToken } = await import(
        '@tinycld/core/client/internal/lib/accept-link-token.native'
    )
    const links = await import('@tinycld/core/client/internal/lib/link-token')
    acceptLinkToken()
    return { Linking, links, keptLink: links.keptLink }
}

function openLink(url: string) {
    for (const listener of listeners) listener({ url })
}

const settle = () => new Promise(resolve => setTimeout(resolve))

async function becomeActive() {
    appState = 'active'
    for (const listener of stateListeners) listener(appState)
    await settle()
}

beforeEach(() => {
    localStorage.clear()
    vi.spyOn(console, 'debug').mockImplementation(() => {})
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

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
    openLink(`${SERVER}/a/reset-password#token=second`)
    expect(seen).toEqual([`${SERVER}/a/reset-password`])
    expect(keptLink('/a/reset-password')).toMatchObject({ token: 'second', server: SERVER })
    expect(keptLink('/a/accept-invite')).toBeNull()
})

test('a second read of the first link does not bring back a token that was used', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    links.forgetLinkToken()
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(links.keptLink('/a/accept-invite')).toBeNull()
})

test('a token that was used while a second link opened does not come back', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    const first = links.lastLinkNumber()
    openLink(`${SERVER}/a/reset-password#token=second`)
    expect(links.finishLink(first)).toBe(false)
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(links.keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
})

// Else the page of the link would start again, and lose what the user typed
test('a second read of a link that is still open is not a second link', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    const first = links.lastLinkNumber()
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(links.lastLinkNumber()).toBe(first)
})

// On Android, a link can start a new activity in the process of the old one. Then no `url` event comes.
test('a second read that gives another link takes the token of that link', async () => {
    const { Linking, keptLink } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    startUrl = `${SERVER}/a/reset-password#token=second`
    expect(await Linking.getInitialURL()).toBe(`${SERVER}/a/reset-password`)
    expect(keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
    expect(keptLink('/a/accept-invite')).toBeNull()
})

// Android gives the link of the old activity until the new one is on the screen
test('the app takes the start link of a new activity when it becomes active', async () => {
    const { Linking, links } = await startApp(null)
    await Linking.getInitialURL()
    startUrl = `${INVITE}#token=${TOKEN}`
    await becomeActive()
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
    expect(links.keptLink('/a/accept-invite')).toMatchObject({ token: TOKEN })
})

test('a return to the app does not bring back a link that opened before', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    openLink(`${SERVER}/a/reset-password#token=second`)
    await becomeActive()
    expect(links.keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
    links.forgetLinkToken()
    await becomeActive()
    expect(links.lateLinkPage()).toBeNull()
    expect(links.keptLink('/a/accept-invite')).toBeNull()
})

test('a new activity opens the page of the same link again, and it is not a second link', async () => {
    const { Linking, links } = await startApp(null)
    await Linking.getInitialURL()
    links.letOneOpenLinks()
    openLink(`${INVITE}#token=${TOKEN}`)
    const number = links.lastLinkNumber()
    links.endRoot()
    await Linking.getInitialURL()
    startUrl = `${INVITE}#token=${TOKEN}`
    await becomeActive()
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
    expect(links.lastLinkNumber()).toBe(number)

    // Only the first time: later, the user can have left the page
    links.settleLateLink()
    await becomeActive()
    expect(links.lateLinkPage()).toBeNull()
})

test('the same link opens again when the old root ends after the new activity is on the screen', async () => {
    const { links } = await startApp(null)
    links.letOneOpenLinks()
    openLink(`${INVITE}#token=${TOKEN}`)
    startUrl = `${INVITE}#token=${TOKEN}`
    await becomeActive()
    expect(links.lateLinkPage()).toBeNull()
    links.endRoot()
    await settle()
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
})

test('a new activity does not open a link that came to its end', async () => {
    const { links } = await startApp(null)
    openLink(`${INVITE}#token=${TOKEN}`)
    links.forgetLinkToken()
    links.endRoot()
    startUrl = `${INVITE}#token=${TOKEN}`
    await becomeActive()
    expect(links.lateLinkPage()).toBeNull()
    expect(links.keptLink('/a/accept-invite')).toBeNull()
})

test('a new activity opens a link that another one replaced, when the user opens it again', async () => {
    const { Linking, links } = await startApp(null)
    openLink(`${INVITE}#token=${TOKEN}`)
    openLink(`${SERVER}/a/reset-password#token=second`)
    links.endRoot()
    startUrl = `${INVITE}#token=${TOKEN}`
    await Linking.getInitialURL()
    await becomeActive()
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
})

test('a link that the user closed and opened again is no ended link', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    links.forgetLinkToken()

    // A read is not a new open by the user
    await Linking.getInitialURL()
    await becomeActive()
    expect(links.hasEnded(TOKEN)).toBe(true)
    expect(links.keptLink('/a/accept-invite')).toBeNull()

    openLink(`${INVITE}#token=${TOKEN}`)
    openLink(`${SERVER}/a/reset-password#token=second`)
    appState = 'background'
    links.endRoot()
    await becomeActive()
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
    expect(links.keptLink('/a/accept-invite')).toMatchObject({ token: TOKEN })
})

// Android gives such an activity the old start link, and the new link as an event
test('the old start link does not take the place of a link that came after the end of the root', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    links.endRoot()
    openLink(`${SERVER}/a/reset-password#token=second`)
    await becomeActive()
    expect(links.lateLinkPage()).toBe('/a/reset-password')
    expect(links.keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
})

test('the read of One does not bring back a link that another one replaced', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    openLink(`${SERVER}/a/reset-password#token=second`)
    links.endRoot()
    expect(await Linking.getInitialURL()).toBe(INVITE)
    expect(links.keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
})

test('the app knows the last 50 links that ended', async () => {
    const { links } = await startApp(null)
    for (let n = 0; n < 60; n += 1) {
        openLink(`${INVITE}#token=token-${n}`)
        links.forgetLinkToken()
    }
    expect(links.hasOpened('token-9')).toBe(false)
    expect(links.hasOpened('token-10')).toBe(true)
    expect(links.hasEnded('token-59')).toBe(true)
})

test('a link is kept before One listens, and its page is late', async () => {
    const { links } = await startApp(null)
    openLink(`${INVITE}#token=${TOKEN}`)
    expect(links.keptLink('/a/accept-invite')).toMatchObject({ token: TOKEN })
    expect(links.lateLinkPage()).toBe('/a/accept-invite')
})

test('One opens the page of a link that comes when it is ready', async () => {
    const { links } = await startApp(null)
    links.letOneOpenLinks()
    openLink(`${INVITE}#token=${TOKEN}`)
    expect(links.keptLink('/a/accept-invite')).toMatchObject({ token: TOKEN })
    expect(links.lateLinkPage()).toBeNull()
})

test('the start link does not take the place of a link that came during its read', async () => {
    const { Linking, links } = await startApp(`${INVITE}#token=${TOKEN}`)
    const read = Linking.getInitialURL()
    openLink(`${SERVER}/a/reset-password#token=second`)
    expect(await read).toBe(INVITE)
    expect(links.lateLinkPage()).toBe('/a/reset-password')
    expect(links.keptLink('/a/reset-password')).toMatchObject({ token: 'second' })
})

test('the log names the page of a link, and not its token or its server', async () => {
    const { Linking } = await startApp(`${INVITE}#token=${TOKEN}`)
    await Linking.getInitialURL()
    openLink(`${SERVER}/a/reset-password#token=second`)
    const lines = JSON.stringify(vi.mocked(console.debug).mock.calls)
    expect(lines).toContain('/a/accept-invite')
    expect(lines).toContain('/a/reset-password')
    expect(lines).not.toMatch(/the-token-of-the-link|second|cloud\.example\.com/)
})

/** As `Libraries/Blob/URLSearchParams.js` of React Native: a name with no `=` has the value `undefined`. */
class ReactNativeSearchParams {
    private pairs: string[][]
    constructor(search: string) {
        const parts = search.replace(/^\?/, '').split('&')
        this.pairs = parts.map(part => part.split('=').map(decodeURIComponent))
    }
    has(name: string) {
        return this.pairs.some(([key]) => key === name)
    }
    get(name: string) {
        const pair = this.pairs.find(([key]) => key === name)
        return pair ? pair[1] : null
    }
}

test('a link that names an empty server is refused with a text for the user', async () => {
    vi.stubGlobal('URLSearchParams', ReactNativeSearchParams)
    const { Linking, keptLink } = await startApp(`tinycld://a/accept-invite?server#token=${TOKEN}`)
    await Linking.getInitialURL()
    expect(keptLink('/a/accept-invite')).toMatchObject({
        server: null,
        refusal: expect.stringContaining('not a server address'),
    })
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

// The page `/api/auth/open/<page>` of the server writes its own names of the pages into the link of the app
test.each([
    ['reset', '/a/reset-password'],
    ['invite', '/a/accept-invite'],
    ['setup', '/a/setup'],
] as const)('the link of the server for "%s" opens the page %s', async (name, page) => {
    const search = `?server=${encodeURIComponent(SERVER)}`
    const { Linking, links } = await startApp(`tinycld://a/${name}${search}#token=${TOKEN}`)
    // One opens the page from this URL
    expect(await Linking.getInitialURL()).toBe(`tinycld:/${page}${search}`)
    expect(links.keptLink(page)).toEqual({ page, token: TOKEN, server: SERVER })

    links.letOneOpenLinks()
    const seen: string[] = []
    Linking.addEventListener('url', ({ url }) => seen.push(url))
    openLink(`tinycld://a/${name}${search}#token=second`)
    expect(seen).toEqual([`tinycld:/${page}${search}`])
    expect(links.keptLink(page)).toMatchObject({ token: 'second', server: SERVER })
})

test('a web address with a name of the server is no page of the app', async () => {
    const { Linking, links } = await startApp(`${SERVER}/a/reset#token=${TOKEN}`)
    await Linking.getInitialURL()
    expect(links.keptLink('/a/reset-password')).toBeNull()
})

// The app has no page for these two. The token stays unused, so the link in the mail still works.
test.each([
    'verify',
    'email-change',
])('the link of the server for "%s" opens a page that says so', async name => {
    const { Linking, links } = await startApp(null)
    await Linking.getInitialURL()
    links.letOneOpenLinks()
    openLink(`${INVITE}#token=${TOKEN}`)
    const number = links.lastLinkNumber()
    const seen: string[] = []
    Linking.addEventListener('url', ({ url }) => seen.push(url))
    openLink(`tinycld://a/${name}?server=https%3A%2F%2Fother.example.com#token=second`)
    expect(seen).toEqual(['tinycld://a/unsupported-link?server=https%3A%2F%2Fother.example.com'])
    expect(links.hasOpened('second')).toBe(false)
    expect(links.lastLinkNumber()).toBe(number)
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
    'reset',
    'verify',
])('a slash at the end of the name "%s" changes nothing', async name => {
    const page = name === 'reset' ? '/a/reset-password' : '/a/unsupported-link'
    const { Linking, links } = await startApp(`tinycld://a/${name}/#token=${TOKEN}`)
    expect(await Linking.getInitialURL()).toBe(`tinycld:/${page}`)
    expect(links.keptLink('/a/reset-password')?.token).toBe(name === 'reset' ? TOKEN : undefined)
})

// One would put the address in its navigation state, with the token
test.each([
    'tinycld://a/later-page?server=https%3A%2F%2Fcloud.example.com',
    'tinycld://a/settings',
    'tinycld://a',
    'tinycld:/a/accept-invite',
    `${SERVER}/a/reset`,
])('One gets the link %s without its token, also when no page uses it', async url => {
    const { Linking, links } = await startApp(`${url}#token=${TOKEN}`)
    expect(await Linking.getInitialURL()).toBe(url)
    expect(links.lastLinkNumber()).toBe(0)
})

test.each([
    null,
    'tinycld://',
    'tinycld://a/settings#section',
    `${SERVER}/a/accept-invite`,
    SERVER,
])('the link %s stays as it is, and no token comes from it', async url => {
    const { Linking, keptLink } = await startApp(url)
    expect(await Linking.getInitialURL()).toBe(url)
    expect(keptLink('/a/accept-invite')).toBeNull()
})
