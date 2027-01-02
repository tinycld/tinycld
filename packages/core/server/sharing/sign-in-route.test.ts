// What `signInByLink` of the app needs from the server, with the route of the fixture package `sharestub`: who can start a
// session in a browser, what a refusal leaves, and whom a cookie names.

import { resolve } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { makeFeatureApp, type ScratchApp, testClients } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'

const EMAIL = 'visitor@example.com'
const COOKIE = '__Host-fb_refresh='

let app: ScratchApp
let server: TestServer
let session: string

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.url}${path}`, {
        method: 'POST',
        // As a browser on the page of the app
        headers: { Origin: server.url, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    })

const share = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    post(`/api/sharestub/share/${path}`, body, { 'X-Share-Token': session, ...headers })

const cookieOf = (response: Response) =>
    response.headers
        .getSetCookie()
        .find(line => line.startsWith(COOKIE))
        ?.split(';')[0]

async function newCode() {
    const response = await share('code', { email: EMAIL })
    expect(response.status, await response.clone().text()).toBe(200)
    const { id } = (await response.json()) as { id: string }
    const mails = await server.mail({ to: EMAIL })
    const code = /Your code: (\S+)/.exec(mails.at(-1)?.text ?? '')?.[1] ?? ''
    return { id, code, email: EMAIL }
}

beforeAll(async () => {
    app = makeFeatureApp(
        resolve(import.meta.dirname, '../../../../tests/fixtures/packages/sharestub')
    )
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    const clients = testClients(server)
    const owner = await clients.signIn('owner')
    const made = await owner.fetch('/api/sharestub/documents?name=note.txt', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'hello',
    })
    const { token } = (await made.json()) as { token: string }
    clients.close()
    const opened = await post('/api/sharestub/share/open', { token })
    session = ((await opened.json()) as { sessionToken: string }).sessionToken
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('a code signs the visitor in: the token of a browser is only in the cookie', async () => {
    const response = await share('sign-in', await newCode())
    expect(response.status, await response.clone().text()).toBe(200)
    expect(cookieOf(response)).toBeDefined()
    expect(await response.json()).not.toHaveProperty('refreshToken')
})

test('the user comes from the address that the code proves, not from the body', async () => {
    const asked = await newCode()
    const response = await share('sign-in', { ...asked, email: 'someone-else@example.com' })
    expect(response.status, await response.clone().text()).toBe(200)
    const { user } = (await response.json()) as { user: { email: string } }
    expect(user.email).toBe(EMAIL)
})

test('a wrong code and a used code leave no cookie', async () => {
    const asked = await newCode()
    const wrong = await share('sign-in', { ...asked, code: `x${asked.code}` })
    expect(wrong.ok).toBe(false)
    expect(cookieOf(wrong)).toBeUndefined()
    expect((await share('sign-in', asked)).status).toBe(200)
    const used = await share('sign-in', asked)
    expect(used.ok).toBe(false)
    expect(cookieOf(used)).toBeUndefined()
})

test('a page of another origin signs nobody in, also with the session of the link', async () => {
    const asked = await newCode()
    const forged = await share('sign-in', asked, { Origin: 'https://evil.example.com' })
    expect(forged.status).toBe(403)
    expect(cookieOf(forged)).toBeUndefined()
    const noSession = await post('/api/sharestub/share/sign-in', asked)
    expect(noSession.ok).toBe(false)
    expect(cookieOf(noSession)).toBeUndefined()
})

test('a route of a package takes nobody from the cookie, and the sign-out ends its session', async () => {
    const signedIn = await share('sign-in', await newCode())
    const cookie = cookieOf(signedIn) ?? ''
    const { accessToken } = (await signedIn.json()) as { accessToken: string }
    const visitor = (headers: Record<string, string>) =>
        post('/api/sharestub/share/visitor', { token: 'x'.repeat(64) }, headers)
    // Not public: the cookie names nobody to it
    expect((await visitor({ Cookie: cookie })).status).toBe(401)
    expect((await visitor({ Authorization: `Bearer ${accessToken}` })).status).toBe(404)

    const headers = { Cookie: cookie, Authorization: `Bearer ${accessToken}` }
    const out = await post('/api/auth/sign-out', {}, headers)
    expect(out.status).toBe(204)
    expect(cookieOf(out)).toBe(COOKIE)
    expect((await post('/api/auth/refresh', {}, { Cookie: cookie })).status).toBe(401)
})
