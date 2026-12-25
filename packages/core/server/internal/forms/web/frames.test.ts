import { testClients } from '@tinycld/core/server/internal/schema-client'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    type FormsServer,
    publishForm,
    startFormsServer,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// Which sites may show the page of a form in a frame, as the headers of the page say it.
let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: Awaited<ReturnType<ReturnType<typeof testClients>['signIn']>>

beforeAll(async () => {
    forms = await startFormsServer()
    server = forms.server
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

const LIST = 'https://a.example https://b.example:8443'
const NONE = "frame-ancestors 'none'"

const tokenOf = (form: Form) => form.path.split('/').at(-1)

async function headersOf(path: string) {
    const page = await server.fetch(path, { headers: { Accept: 'text/html' } })
    expect(page.status).toBe(200)
    const policy = page.headers.get('content-security-policy') ?? ''
    const sites = policy.split(';').find(part => part.trim().startsWith('frame-ancestors'))
    return { sites: sites?.trim(), frameOptions: page.headers.get('x-frame-options') }
}

const anySite = { sites: 'frame-ancestors *', frameOptions: null }
const listed = {
    sites: 'frame-ancestors https://a.example https://b.example:8443',
    frameOptions: null,
}

describe('the frame rule of the page of a form', () => {
    test('a form with no list lets each site show it', async () => {
        const form = await publishForm(admin)
        expect(await headersOf(`/p/forms/${tokenOf(form)}`)).toEqual(anySite)
    })

    test('a form with a list lets only those sites show it, also when it is off', async () => {
        for (const enabled of [true, false]) {
            const form = await publishForm(admin, { allowed_domains: LIST, enabled })
            expect(await headersOf(`/p/forms/${tokenOf(form)}?theme=dark`)).toEqual(listed)
        }
    })

    // The page then says only that the form is not available
    test('a token of no form lets each site show the page', async () => {
        expect(await headersOf('/p/forms/nope')).toEqual(anySite)
    })

    // The page decodes the token of its address one more time than the server does, and would show the form of the link
    test('a token with a character that no token has lets no site show the page', async () => {
        const form = await publishForm(admin, { allowed_domains: LIST })
        const token = tokenOf(form) ?? ''
        const first = token.charCodeAt(0).toString(16)
        const paths = {
            twice: `%25${first}${token.slice(1)}`,
            thrice: `%2525${first}${token.slice(1)}`,
            slash: `${token}%252F`,
            space: `${token}%20`,
        }
        for (const [name, encoded] of Object.entries(paths)) {
            const shown = await headersOf(`/p/forms/${encoded}`)
            expect(shown, name).toEqual({ sites: NONE, frameOptions: 'DENY' })
        }
    })

    test('no other page can be in a frame', async () => {
        const form = await publishForm(admin)
        const token = tokenOf(form)
        for (const path of [`/p/forms/${token}/x`, '/p/forms', '/a', '/', `/p/%66orms/${token}`]) {
            expect(await headersOf(path), path).toEqual({ sites: NONE, frameOptions: 'DENY' })
        }
    })
})
