import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { countShareDownload } from '@tinycld/core/server/sharing/count-download'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, int, text } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    links: collection({
        fields: {
            downloads: int({ required: true, default: 0 }),
            day_downloads: int({ required: true, default: 0 }),
            download_day: text(),
        },
        rules: everyone,
    }),
})
`

const SERVER = `
import { routes } from 'ferrobase:server'
import { countShareDownload } from '@tinycld/core/server/sharing/count-download'
import { downloadLimitReached } from '@tinycld/core/server/sharing/downloads'

routes.post('/download', async (request, { admin: { db } }) => {
    const id = await request.json()
    const counted = await countShareDownload(db, {
        read: async tx => {
            const row = await tx.get('widgets/links', id)
            return row && {
                count: row.downloads,
                dayCount: row.day_downloads,
                day: row.download_day ?? '',
            }
        },
        write: (tx, next) =>
            tx.update('widgets/links', id, {
                downloads: next.count,
                day_downloads: next.dayCount,
                download_day: next.day,
            }),
    })
    return counted ? new Response(null, { status: 204 }) : downloadLimitReached()
}, { public: true })
`

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
})
afterAll(() => app?.remove())

/** A server with the limits of an operator, 0 is "no limit". */
function serverWith(perLink: number, perDay: number) {
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        vi.stubEnv('FERROBASE_PKG_CORE_SHARE_DOWNLOADS_PER_LINK', String(perLink))
        vi.stubEnv('FERROBASE_PKG_CORE_SHARE_DOWNLOADS_PER_LINK_PER_DAY', String(perDay))
        try {
            server = await startServer({ app: app.dir, env: 'test' })
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
    })

    return {
        async link(counters = {}) {
            const id = newId()
            await insert(owner, 'widgets/links', { id, ...counters })
            return id
        },
        download: async (id: string) => {
            const init = { method: 'POST', body: JSON.stringify(id) }
            return (await server.fetch('/api/widgets/download', init)).status
        },
        counters: async (id: string) =>
            (await rows(owner, 'widgets/links')).find(row => row.id === id),
        settings: () => rows(owner, 'core/settings'),
    }
}

const today = () => new Date().toISOString().slice(0, 10)

describe('the downloads of a link with a limit per link', () => {
    const { link, download, counters, settings } = serverWith(2, 0)

    test('end at the limit, and the refused one counts nothing', async () => {
        const before = await settings()
        const id = await link()
        expect(await download(id)).toBe(204)
        expect(await download(id)).toBe(204)
        expect(await download(id)).toBe(429)
        expect(await counters(id)).toMatchObject({ downloads: 2, day_downloads: 2 })
        // The question for the limits stores no row
        expect(await settings()).toEqual(before)
    })

    test('two downloads at one time at the last place get one place', async () => {
        const id = await link({ downloads: 1, day_downloads: 1, download_day: today() })
        const statuses = await Promise.all([download(id), download(id)])
        expect(statuses.sort()).toEqual([204, 429])
        expect(await counters(id)).toMatchObject({ downloads: 2, day_downloads: 2 })
    })
})

describe('the downloads of a link with a limit per day', () => {
    const { link, download, counters } = serverWith(0, 2)

    test('end at the limit of the day', async () => {
        const id = await link()
        expect(await download(id)).toBe(204)
        expect(await download(id)).toBe(204)
        expect(await download(id)).toBe(429)
        expect(await counters(id)).toMatchObject({ downloads: 2, day_downloads: 2 })
    })

    test('start again on a new day', async () => {
        const id = await link({ downloads: 9, day_downloads: 2, download_day: '2020-01-01' })
        expect(await download(id)).toBe(204)
        expect(await counters(id)).toMatchObject({
            downloads: 10,
            day_downloads: 1,
            download_day: today(),
        })
    })
})

describe('the downloads of a link with no limit', () => {
    const { link, download, counters } = serverWith(0, 0)

    test('count on', async () => {
        const id = await link({ downloads: 1000, day_downloads: 1000, download_day: today() })
        expect(await download(id)).toBe(204)
        expect(await counters(id)).toMatchObject({ downloads: 1001, day_downloads: 1001 })
    })
})

// A route gives a 500 and a line in the error log for each of these: never a download with no limit
describe('limits that cannot be read', () => {
    const refusal = (reason: string, message: string) =>
        Object.assign(new Error(message), { reason })
    const counters = { read: vi.fn(), write: vi.fn() }

    /** A `db` whose `create` does what `create` does. `kept` counts the transactions that were not undone. */
    function dbWith(create: () => Promise<unknown>) {
        const kept = vi.fn()
        async function transaction<T>(run: (tx: { create: typeof create }) => Promise<T>) {
            const result = await run({ create })
            kept()
            return result
        }
        return { db: { transaction }, kept }
    }

    test('the question failed: its own error goes on', async () => {
        const failure = new Error('disk full')
        const { db } = dbWith(() => Promise.reject(failure))
        await expect(countShareDownload(db, counters)).rejects.toBe(failure)
        expect(counters.write).not.toHaveBeenCalled()
    })

    test.each([
        ['core did not answer', () => Promise.resolve({}), 'no answer'],
        [
            'the answer is not text of limits',
            () => Promise.reject(refusal('share_download_limits', 'oops')),
            'JSON',
        ],
        [
            'the answer lacks a limit',
            () => Promise.reject(refusal('share_download_limits', '{"lifetime":1}')),
            'perDay',
        ],
    ])('are an error when %s', async (_case, create, text) => {
        const { db, kept } = dbWith(create)
        counters.read.mockResolvedValue({ count: 0, dayCount: 0, day: '' })
        await expect(countShareDownload(db, counters)).rejects.toThrow(text)
        expect(counters.write).not.toHaveBeenCalled()
        // The transaction of the question is undone, so no row of it can stay
        expect(kept).not.toHaveBeenCalled()
    })
})
