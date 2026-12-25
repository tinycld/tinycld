import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    denied,
    insert,
    rows,
    type SignedInClient,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const SETTINGS = 'core/settings'
const ABOVE_32_BITS = 5 * 2 ** 40 + 1
const refused = (field: string) => ({ code: 'rejected', reason: 'bad_limit', field })

async function limitRow(client: SignedInClient) {
    const all = await rows(client, SETTINGS)
    return all.find(row => row.app === STORAGE_LIMIT.app && row.name === STORAGE_LIMIT.name)
}

async function saveLimit(client: SignedInClient, value: Row[string]) {
    const row = await limitRow(client)
    if (row) await update(client, SETTINGS, String(row.id), { value })
    else await insert(client, SETTINGS, { id: newId(), ...STORAGE_LIMIT, value })
}

const BAD_VALUES = [-1, 1.5, '5', null, {}]

describe('a write of the storage limit of a user', () => {
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        server = await startCoreServer()
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
    })

    test.each(['member', 'guest'] as const)('a %s cannot make the limit', async role => {
        const client = await clients.signIn(role)
        await expect(saveLimit(client, 10)).rejects.toMatchObject(denied)
        expect(await limitRow(owner)).toBeUndefined()
    })

    test.each(BAD_VALUES)('a new row refuses the limit %j', async value => {
        await expect(saveLimit(owner, value)).rejects.toMatchObject(refused('value'))
        expect(await limitRow(owner)).toBeUndefined()
    })

    test('keeps a limit above 2^32 exact', async () => {
        await saveLimit(owner, ABOVE_32_BITS)
        expect((await limitRow(owner))?.value).toBe(5_497_558_138_881)
    })

    describe('of a limit that is there', () => {
        beforeAll(() => saveLimit(owner, ABOVE_32_BITS))

        test.each(BAD_VALUES)('a change refuses the limit %j', async value => {
            await expect(saveLimit(owner, value)).rejects.toMatchObject(refused('value'))
            expect((await limitRow(owner))?.value).toBe(ABOVE_32_BITS)
        })

        // The server refuses a number of JSON that JavaScript cannot hold exactly, so the hook does not see it
        test('refuses the limit 2^53', async () => {
            await expect(saveLimit(owner, 2 ** 53)).rejects.toMatchObject({ code: 'invalid_row' })
            expect((await limitRow(owner))?.value).toBe(ABOVE_32_BITS)
        })

        test.each([0, Number.MAX_SAFE_INTEGER])('accepts the limit %d', async value => {
            await saveLimit(owner, value)
            expect((await limitRow(owner))?.value).toBe(value)
        })

        // A guest does not read the settings, so for a guest the row is not there
        test.each([
            ['member', denied],
            ['guest', unseen],
        ] as const)('a %s cannot change the limit', async (role, refusal) => {
            const client = await clients.signIn(role)
            const id = String((await limitRow(owner))?.id)
            await expect(update(client, SETTINGS, id, { value: 10 })).rejects.toMatchObject(refusal)
        })

        test.each([
            ['name', { name: 'kept' }],
            ['app', { app: 'other' }],
        ])('refuses a rename of the row by `%s`', async (field, change) => {
            const id = String((await limitRow(owner))?.id)
            await expect(update(owner, SETTINGS, id, change)).rejects.toMatchObject(refused(field))
            expect(await limitRow(owner)).toBeDefined()
        })

        test('lets another app use the same name', async () => {
            const row = { id: newId(), app: 'other', name: STORAGE_LIMIT.name, value: 'text' }
            await expect(insert(owner, SETTINGS, row)).resolves.toBeDefined()
        })
    })
})

// A server of its own has no row of the limit, so a row can take its name
describe('a rename into the storage limit', () => {
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    beforeAll(async () => {
        server = await startCoreServer()
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
    })

    test('has the check of the value', async () => {
        const id = newId()
        await insert(owner, SETTINGS, { id, app: STORAGE_LIMIT.app, name: 'other', value: -1 })
        const name = { name: STORAGE_LIMIT.name }
        await expect(update(owner, SETTINGS, id, name)).rejects.toMatchObject(refused('value'))
        await update(owner, SETTINGS, id, { ...name, value: 7 })
        expect((await limitRow(owner))?.value).toBe(7)
    })
})

// Core has no function yet that gives the limits, so the copy of the app gets a route that does
const PROBE = `
import { routes } from 'ferrobase:server'
import { orgStorageLimit, readUserStorageLimit, serverLimit } from './internal/quota/limits'
import { shareDownloadLimits } from './internal/sharing/download-limits'

routes.get(
    '/limits-probe',
    async (_request, ctx) =>
        Response.json({
            perOrg: orgStorageLimit(),
            perUser: await readUserStorageLimit(ctx.admin.db),
            maxUsers: serverLimit('maxUsers'),
            downloads: shareDownloadLimits(),
        }),
    { public: true }
)
`

function addProbe(app: ScratchApp): void {
    const server = join(app.dir, 'packages/core/server')
    writeFileSync(join(server, 'limits-probe.ts'), PROBE)
    const index = join(server, 'index.ts')
    writeFileSync(index, `${readFileSync(index, 'utf8')}\nimport './limits-probe'\n`)
}

describe('the limits that the server reads', () => {
    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient
    let directory: string

    /** A write with no hook, as no client can make it. */
    function storeLimit(json: string) {
        const [path] = globSync(join(directory, '*/db/data.sqlite'))
        // The server can write at this time, and with no `timeout` SQLite does not wait for the end of that write
        const database = new DatabaseSync(path, { timeout: 5_000 })
        try {
            const sql = 'UPDATE core_settings SET value = ? WHERE app = ? AND name = ?'
            const { changes } = database
                .prepare(sql)
                .run(json, STORAGE_LIMIT.app, STORAGE_LIMIT.name)
            expect(changes).toBe(1)
        } finally {
            database.close()
        }
    }

    const answer = () => server.fetch('/api/core/limits-probe')
    const limits = async () => (await answer()).json()

    beforeAll(async () => {
        app = makeScratchApp({})
        addProbe(app)
        addPage(app)
        // The data of the server goes there
        directory = mkdtempSync(join(tmpdir(), 'tinycld-limits-'))
        vi.stubEnv('TMPDIR', directory)
        vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(ABOVE_32_BITS))
        vi.stubEnv('FERROBASE_PKG_CORE_MAX_USERS', '-3')
        vi.stubEnv('FERROBASE_PKG_CORE_SHARE_DOWNLOADS_PER_LINK', '12')
        vi.stubEnv('FERROBASE_PKG_CORE_SHARE_DOWNLOADS_PER_LINK_PER_DAY', '7')
        try {
            server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
        app?.remove()
        rmSync(directory, { recursive: true, force: true })
    })

    const downloads = { lifetime: 12, perDay: 7 }
    const fromConfig = { perOrg: ABOVE_32_BITS, maxUsers: 0, downloads }

    test('are those of the operator, and 0 is the limit of a user with no row', async () => {
        expect(await limits()).toEqual({ ...fromConfig, perUser: 0 })
    })

    test('have the limit of a user from its row', async () => {
        await saveLimit(owner, ABOVE_32_BITS + 1)
        expect(await limits()).toEqual({ ...fromConfig, perUser: ABOVE_32_BITS + 1 })
    })

    test('are an error, and not "no limit", with a stored value that is no limit', async () => {
        await saveLimit(owner, ABOVE_32_BITS)
        for (const json of ['-1', '"5"', '1.5', 'null']) {
            storeLimit(json)
            expect((await answer()).status, json).toBe(500)
        }
    })
})
