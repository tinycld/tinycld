import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { SHARE_FILE_MS } from '@tinycld/core/server/sharing/file-ticket'
import {
    proveShareContract,
    type ShareUnderTest,
} from '@tinycld/core/server/sharing/share-contract'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

// The recipe "Share links" of CONVERSION.md runs here, as it is written there. The main subject is its offboard hook.

const root = resolve(import.meta.dirname, '../../../..')
const guide = readFileSync(join(root, 'CONVERSION.md'), 'utf8')

/** The one example of the guide that has this text. */
function readExample(part: string): string {
    const found = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)]
        .map(([, code]) => code)
        .filter(code => code.includes(part))
    expect(found, part).toHaveLength(1)
    return found[0]
}

/** The schema of the example app, with the collection of the links. */
function readSchema(): string {
    const start = 'export default defineSchema({ '
    const schema = readExample(`${start}orders`)
    return schema
        .replace('    and,\n', '    and,\n    bool,\n    int,\n')
        .replace(start, () => `${readExample('const share_links')}\n${start}share_links, `)
}

const PROBE = `
import { files, routes } from 'ferrobase:server'

const open = { public: true }
routes.post('/probe/photo', async (_request, { admin: { db } }) => {
    const { id: image } = await files.put('png', { name: 'a.png', type: 'image/png' })
    const { id } = await db.create('widgets/photos', { title: 'Sunset', image })
    return Response.json(id)
}, open)
routes.post('/probe/link', async (request, { admin: { db } }) => {
    const { id, change } = await request.json()
    await db.update('widgets/share_links', id, change)
    return new Response(null, { status: 204 })
}, open)
routes.post('/probe/replace', async (request, { admin: { db } }) => {
    const { id: image } = await files.put('jpg', { name: 'b.jpg', type: 'image/jpeg' })
    await db.update('widgets/photos', await request.json(), { image })
    return new Response(null, { status: 204 })
}, open)
routes.post('/probe/delete', async (request, { admin: { db } }) => {
    const { collection, id } = await request.json()
    await db.delete(collection, id)
    return new Response(null, { status: 204 })
}, open)
routes.get('/probe/links', async (_request, { admin: { db } }) =>
    Response.json(await db.find('widgets/share_links')), open)
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let photo: string

beforeAll(async () => {
    app = makeScratchApp({
        'schema.ts': readSchema(),
        'server/index.ts': "import './share'\nimport './share-offboard'\nimport './probe'\n",
        'server/share.ts': readExample("'/share/open'"),
        'server/share-offboard.ts': readExample('linksClosed'),
        'server/probe.ts': PROBE,
    })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    // `share.ts` imports a file that this command writes
    app.run(['types'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    photo = await newPhoto()
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const newPhoto = async (): Promise<string> => (await post('probe/photo', {})).json()

const post = (path: string, body: unknown, session = '') =>
    fetch(`${server.url}/api/widgets/${path}`, {
        method: 'POST',
        headers: { 'X-Share-Token': session },
        body: JSON.stringify(body),
    })

/** A link that the user makes, and the open session of a visitor. */
async function share(user: SignedInClient, shared = photo) {
    const args = { photo: shared, role: 'editor' }
    const { token } = (await user.connection.call('widgets.sharePhoto', args)) as { token: string }
    const response = await post('share/open', { token })
    expect(response.status, await response.clone().text()).toBe(200)
    const { sessionToken } = await response.json()
    return {
        token,
        open: () => post('share/open', { token }),
        change: () => post('share/title', { title: 'Sunrise' }, sessionToken),
        show: () =>
            fetch(`${server.url}/api/widgets/share/photo`, {
                headers: { 'X-Share-Token': sessionToken },
            }),
        download: () => post('share/download', {}, sessionToken),
        addresses: (records: string[]) => post('share/addresses', { records }, sessionToken),
        read: async (): Promise<Row | undefined> => {
            const links: Row[] = await (await fetch(`${server.url}/api/widgets/probe/links`)).json()
            return links.find(link => link.token === token)
        },
    }
}

async function remove(leaver: SignedInClient, heir?: SignedInClient) {
    const query = heir ? `?transferTo=${heir.id}` : ''
    const response = await owner.fetch(`/api/auth/admin/users/${leaver.id}${query}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    return { status: response.status, answer: await response.json() }
}

async function changeUser(user: SignedInClient, change: { role: string } | { disabled: boolean }) {
    const response = await owner.fetch(`/api/auth/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(change),
    })
    expect(response.status, await response.text()).toBe(200)
}

/**
 * Each way in which a visitor uses a link: the first opening, an open session, the address of a new ticket, and the
 * addresses that were signed before.
 */
async function usesOf(link: Awaited<ReturnType<typeof share>>) {
    const shown = await fileUrlOf(await link.show())
    const downloaded = await fileUrlOf(await link.download())
    return () =>
        Promise.all([
            link.open(),
            link.change(),
            link.show(),
            link.download(),
            link.addresses([photo]),
            fetch(shown),
            fetch(downloaded),
        ])
}

async function expectGone(uses: () => Promise<Response[]>) {
    // A success has no error body, and its status shows what was not refused
    const answerOf = async (response: Response) =>
        response.status < 400 ? [response.status] : refusalOf(response)
    const answers = await Promise.all((await uses()).map(answerOf))
    expect(answers).toEqual(answers.map(() => [410, 'link_gone']))
}

async function expectOpen(uses: () => Promise<Response[]>) {
    const statuses = (await uses()).map(response => response.status)
    expect(statuses).toEqual([200, 204, 200, 200, 200, 200, 200])
}

async function refusalOf(response: Response) {
    const { error } = await response.json()
    return [response.status, error.code]
}

test('the recipe has correct types', () => {
    const { stdout } = spawnSync(
        join(root, 'node_modules/.bin/tsc'),
        ['--noEmit', '--listFiles', '-p', 'packages/widgets/server'],
        { cwd: app.dir, encoding: 'utf8' }
    )
    const lines = stdout.split('\n').filter(line => line.includes('packages/widgets/server/share'))
    // The control: tsc read the two files
    expect(lines.filter(line => line.endsWith('/share.ts'))).toHaveLength(1)
    expect(lines.filter(line => line.endsWith('/share-offboard.ts'))).toHaveLength(1)
    expect(lines.filter(line => line.includes('error'))).toEqual([])
})

/** The address in the answer of a route. It needs no header. */
async function fileUrlOf(response: Response) {
    expect(response.status, await response.clone().text()).toBe(200)
    const { fileUrl } = await response.json()
    return `${server.url}${fileUrl}`
}

const kindOf = (response: Response) => response.headers.get('Content-Disposition')?.split(';')[0]

test('the page shows the file from its address, which counts no download', async () => {
    const link = await share(await clients.signIn('member'))
    const shown = await link.show()
    expect(await shown.clone().json()).toMatchObject({
        mimeType: 'image/png',
        size: 3,
        expiresAt: null,
    })
    const url = await fileUrlOf(shown)
    for (let count = 0; count < 2; count++) {
        const response = await fetch(url)
        expect(response.status).toBe(200)
        expect(response.headers.get('Content-Type')).toBe('image/png')
        expect(kindOf(response)).toBe('inline')
        expect(await response.text()).toBe('png')
    }
    expect(await link.read()).toMatchObject({ downloads: 0, day_downloads: 0 })
})

test('the request for a download counts, and the GETs of its address do not', async () => {
    const link = await share(await clients.signIn('member'))
    const url = await fileUrlOf(await link.download())
    expect(await link.read()).toMatchObject({ downloads: 1, day_downloads: 1 })
    for (let count = 0; count < 2; count++) {
        const response = await fetch(url)
        expect(kindOf(response)).toBe('attachment')
        expect(await response.text()).toBe('png')
    }
    expect(await link.read()).toMatchObject({ downloads: 1, day_downloads: 1 })
})

test('the address of a file ends with its link, and is no session', async () => {
    const link = await share(await clients.signIn('member'))
    const url = await fileUrlOf(await link.show())
    const fileToken = new URL(url).searchParams.get('fileToken') ?? ''
    const asSession = await post('share/title', { title: 'Stolen' }, fileToken)
    expect(await refusalOf(asSession)).toEqual([401, 'invalid_token'])
    await changeRow(link, { is_active: false })
    expect(await refusalOf(await fetch(url))).toEqual([410, 'link_gone'])
    // The control: the address was good
    await changeRow(link, { is_active: true })
    expect((await fetch(url)).status).toBe(200)
})

test('a body that is not JSON opens no link', async () => {
    const response = await fetch(`${server.url}/api/widgets/share/open`, {
        method: 'POST',
        body: 'no JSON',
    })
    expect(await refusalOf(response)).toEqual([404, 'link_not_found'])
})

describe('the owner of a link leaves', () => {
    test('with a new owner, the link and an open session go on', async () => {
        const [leaver, heir] = [await clients.signIn('member'), await clients.signIn('member')]
        const link = await share(leaver)
        expect(await rows(heir, 'widgets/share_links')).toEqual([])

        const { status, answer } = await remove(leaver, heir)
        expect(status).toBe(200)
        expect(answer.reassigned).toEqual({ 'widgets/share_links.owner': 1 })
        const expected = { token: link.token, owner: heir.id, created_by: leaver.id }
        expect(await rows(heir, 'widgets/share_links')).toMatchObject([expected])
        expect(await link.read()).toMatchObject({ ...expected, is_active: true })
        expect((await link.change()).status).toBe(204)
        expect((await link.open()).status).toBe(200)
    })

    test('with no new owner, the link closes, also for an open session, and its row stays', async () => {
        const [leaver, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const link = await share(leaver)
        const linkOfOther = await share(other)
        expect((await link.change()).status).toBe(204)

        const { status, answer } = await remove(leaver)
        expect(status).toBe(200)
        expect(answer.packages.widgets).toEqual({ linksClosed: 1 })
        expect(await refusalOf(await link.change())).toEqual([410, 'link_gone'])
        expect(await refusalOf(await link.open())).toEqual([410, 'link_gone'])
        const { id } = leaver
        expect(await link.read()).toMatchObject({ is_active: false, owner: id, created_by: id })
        expect((await linkOfOther.change()).status).toBe(204)
    })

    test('with a guest as the new owner, the links close, also for an open session', async () => {
        const [leaver, guest] = [await clients.signIn('member'), await clients.signIn('member')]
        const other = await share(await clients.signIn('member'))
        const [link, second, closed] = [
            await share(leaver),
            await share(leaver),
            await share(leaver),
        ]
        await changeRow(closed, { is_active: false })
        // The new owner was a member, and made a link then
        const ofGuest = await share(guest)
        await changeUser(guest, { role: 'guest' })
        // The link of the guest is closed at once, and the one of the member goes on
        expect((await ofGuest.change()).status).toBe(410)
        expect((await link.change()).status).toBe(204)

        const { status, answer } = await remove(leaver, guest)
        expect(status).toBe(200)
        expect(answer.reassigned).toEqual({ 'widgets/share_links.owner': 3 })
        expect(answer.packages.widgets).toEqual({ linksClosed: 3 })
        for (const [{ change, open, read }, maker] of [
            [link, leaver],
            [second, leaver],
            [ofGuest, guest],
        ] as const) {
            expect(await refusalOf(await change())).toEqual([410, 'link_gone'])
            expect(await refusalOf(await open())).toEqual([410, 'link_gone'])
            const expected = { is_active: false, owner: guest.id, created_by: maker.id }
            expect(await read()).toMatchObject(expected)
        }
        expect((await other.change()).status).toBe(204)
        // Why they close: the guest cannot see them
        expect(await rows(guest, 'widgets/share_links')).toEqual([])
    })

    test('a guest can make no link', async () => {
        const guest = await clients.signIn('guest')
        // The function reads the photo with the rules of the caller
        await expect(share(guest)).rejects.toThrow('This photo does not exist.')
        expect(await rows(guest, 'widgets/share_links')).toEqual([])
    })
})

describe('the owner of a link cannot hold it', () => {
    // Each test here uses one link many times, and all tests of the file have one network
    beforeEach(() => server.clock.advance(61_000))

    test.each([
        ['is made a guest', { role: 'guest' }, { role: 'member' }],
        ['is disabled', { disabled: true }, { disabled: false }],
    ])('a link of an owner who %s is closed, and opens again later', async (_case, away, back) => {
        const user = await clients.signIn('member')
        const link = await share(user)
        const uses = await usesOf(link)
        await expectOpen(uses)
        const row = await link.read()

        await changeUser(user, away)
        await expectGone(uses)
        expect(await link.read()).toEqual(row)

        await changeUser(user, back)
        await expectOpen(uses)
    })

    test('a link of a deleted owner is closed, also when its row says open', async () => {
        const leaver = await clients.signIn('member')
        const link = await share(leaver)
        const uses = await usesOf(link)
        expect((await remove(leaver)).status).toBe(200)
        // The offboard hook of the recipe closed the row. This is a package that has no such hook
        await changeRow(link, { is_active: true })
        expect(await link.read()).toMatchObject({ is_active: true, owner: leaver.id })
        await expectGone(uses)
    })

    test('a link with no owner is closed', async () => {
        const link = await share(await clients.signIn('member'))
        const uses = await usesOf(link)
        await changeRow(link, { owner: null })
        await expectGone(uses)
    })
})

/** Changes the row of a link, as its owner does with a function that the recipe does not show. */
async function changeRow(link: Awaited<ReturnType<typeof share>>, change: object) {
    const response = await post('probe/link', { id: (await link.read())?.id, change })
    expect(response.status).toBe(204)
}

test('a new token in the same row ends the old link and its open sessions', async () => {
    const link = await share(await clients.signIn('member'))
    expect((await link.change()).status).toBe(204)
    const token = 'n'.repeat(64)
    await changeRow(link, { token })
    expect(await refusalOf(await link.open())).toEqual([404, 'link_not_found'])
    expect(await refusalOf(await link.change())).toEqual([404, 'link_not_found'])
    expect((await post('share/open', { token })).status).toBe(200)
})

/** For the contract: a photo and a link of its own, and each change of the two. */
async function makeShare(): Promise<ShareUnderTest> {
    const record = await newPhoto()
    const user = await clients.signIn('member')
    const link = await share(user, record)
    const { id } = (await link.read()) as Row
    const probe = async (path: string, body: unknown) => {
        const response = await post(path, body)
        expect(response.status, await response.text()).toBe(204)
    }
    return {
        record,
        addressOf: async other => {
            const response = await link.addresses([other])
            if ([401, 404, 410].includes(response.status)) return null
            expect(response.status, await response.clone().text()).toBe(200)
            const [address] = await response.json()
            return address
        },
        open: address => fetch(`${server.url}${address}`),
        changes: {
            moveOut: 'a link opens one photo, there is no folder',
            trash: () => probe('probe/delete', { collection: 'widgets/photos', id: record }),
            replaceFile: () => probe('probe/replace', record),
            close: () => changeRow(link, { is_active: false }),
            end: () => changeRow(link, { expires_at: 1 }),
            remove: () => probe('probe/delete', { collection: 'widgets/share_links', id }),
            suspendOwner: () => changeUser(user, { disabled: true }),
        },
    }
}

test('a link opens only its own files', () => proveShareContract(makeShare))

test('a list of more than 100 files is a bad request', async () => {
    const link = await share(owner)
    const many = Array.from({ length: 101 }, () => photo)
    expect((await link.addresses(many)).status).toBe(400)
    const answer = await link.addresses(many.slice(1))
    expect(answer.status).toBe(200)
    expect(await answer.json()).toHaveLength(100)
})

// The last test: it moves the clock
test('a page that wakes with many ended addresses can still ask for new ones', async () => {
    const link = await share(owner)
    const url = await fileUrlOf(await link.show())
    await server.clock.advance(SHARE_FILE_MS + 1_000)
    const ended = await fetch(url)
    const wrong = await fetch(`${url}x`)
    expect([ended.status, await ended.text()]).toEqual([401, await wrong.text()])
    for (let count = 0; count < 120; count++) expect((await fetch(url)).status).toBe(401)
    expect((await link.show()).status).toBe(200)
    expect((await link.open()).status).toBe(200)
})
