import { globSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)
const CROP = '{"x":0,"y":0,"zoom":2,"aspect":1.5}'
const PATH = '/api/core/public-config'
const DSN = 'https://public@reports.test/7'
const DEFAULTS = {
    product: 'tinycld',
    sentryDsn: null,
    environment: 'production',
    privacyUrl: null,
    sourceUrl: null,
    org: { name: 'Test Organization', logoUrl: null, logoCrop: null },
}

/** The settings of a test server come from the environment of the process that starts it. */
async function withSettings(
    settings: Record<string, string>,
    start: () => Promise<TestServer>
): Promise<TestServer> {
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
    try {
        return await start()
    } finally {
        vi.unstubAllEnvs()
    }
}

describe('with no setting', () => {
    let server: TestServer
    beforeAll(async () => {
        server = await startCoreServer()
    })
    afterAll(() => server?.stop())

    test('the answer has the defaults, and it needs no session', async () => {
        const answer = await server.fetch(PATH)
        expect(answer.status).toBe(200)
        expect(await answer.json()).toEqual(DEFAULTS)
    })
})

describe('with the settings of the operator', () => {
    let server: TestServer
    beforeAll(async () => {
        const settings = {
            FERROBASE_PKG_CORE_SENTRY_DSN: DSN,
            FERROBASE_PKG_CORE_ENVIRONMENT: 'staging',
            FERROBASE_PKG_CORE_PRIVACY_URL: 'https://legal.example.com/privacy?lang=en#data',
            FERROBASE_PKG_CORE_SOURCE_URL: 'https://code.example.com:8443/tinycld',
        }
        server = await withSettings(settings, () => startCoreServer())
    })
    afterAll(() => server?.stop())

    test('the answer has them, and a signed-in user gets the same', async () => {
        const expected = {
            product: 'tinycld',
            sentryDsn: DSN,
            environment: 'staging',
            privacyUrl: 'https://legal.example.com/privacy?lang=en#data',
            sourceUrl: 'https://code.example.com:8443/tinycld',
            org: DEFAULTS.org,
        }
        expect(await (await server.fetch(PATH)).json()).toEqual(expected)
        const user = await server.signIn({ role: 'owner' })
        expect(await (await user.fetch(PATH)).json()).toEqual(expected)
    })
})

const PASSWORD = 'secret-of-the-operator'

/** Changes the database of the server whose data is in `directory`, so that a read of the branding row fails. */
function breakBranding(directory: string, sql: string) {
    const [path] = globSync(join(directory, '*/db/data.sqlite'))
    // The server can write at this time, and with no `timeout` SQLite does not wait for the end of that write
    const database = new DatabaseSync(path, { timeout: 5_000 })
    try {
        database.exec(sql)
    } finally {
        database.close()
    }
}

const RENAME_TABLE = 'ALTER TABLE core_org_branding RENAME TO gone'
/** After `RENAME_TABLE`: the next read fails too, with another error. */
const RENAME_COLUMN = `ALTER TABLE gone RENAME TO core_org_branding;
ALTER TABLE core_org_branding RENAME COLUMN name TO gone`

describe('with addresses that the app refuses', () => {
    let server: TestServer
    let directory: string

    /** The files of the server that have `text`, such as its database. */
    const filesWith = (text: string) =>
        readdirSync(directory, { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile())
            .map(entry => join(entry.parentPath, entry.name))
            .filter(file => readFileSync(file).includes(text))

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-public-config-'))
        const settings = {
            // The data of the server goes there too
            TMPDIR: directory,
            FERROBASE_PKG_CORE_PRIVACY_URL: `https://name:${PASSWORD}@legal.example.com/privacy`,
            // Longer than a key of the store can be
            FERROBASE_PKG_CORE_SOURCE_URL: `http://code.example.com/${'a'.repeat(5_000)}`,
        }
        server = await startWithLog(directory, binary =>
            withSettings({ ...settings, FERROBASE_BIN: binary }, () => startCoreServer())
        )
    })
    afterAll(async () => {
        await server?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    const lines = (key: string) => linesOf(directory, 'core.public-config', key)

    test('the answer has none, and the log names each one time', async () => {
        for (let count = 0; count < 3; count++) {
            expect(await (await server.fetch(PATH)).json()).toEqual(DEFAULTS)
        }
        // A last request with a line of its own: a second line of a setting is before that one in the log
        breakBranding(directory, RENAME_TABLE)
        await server.fetch(PATH)
        await untilPasses(() => {
            expect(linesOf(directory, 'branding_unreadable')).toHaveLength(1)
        })
        expect(lines('privacyUrl')).toHaveLength(1)
        expect(lines('sourceUrl')).toHaveLength(1)
        expect(logOf(directory)).not.toContain(PASSWORD)
        // The mark of the line is in the database, so the search looks at the correct files
        expect(filesWith('public-config.refused:')).not.toEqual([])
        expect(filesWith(PASSWORD)).toEqual([])
    })
})

describe('the organization', () => {
    let server: TestServer
    let directory: string
    let clients: ReturnType<typeof testClients>
    let owner: SignedInClient

    const NONE = { name: null, logoUrl: null, logoCrop: null }

    async function org() {
        const answer = await server.fetch(PATH)
        expect(answer.status).toBe(200)
        const { org: found, ...others } = (await answer.json()) as typeof DEFAULTS
        const { org: _named, ...defaults } = DEFAULTS
        expect(others).toEqual(defaults)
        return found
    }

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-public-config-'))
        server = await startWithLog(directory, binary =>
            withSettings({ FERROBASE_BIN: binary, TMPDIR: directory }, () =>
                // The one environment with the accounts and no row
                startCoreServer('test-setup')
            )
        )
        clients = testClients(server)
        owner = await clients.signIn('owner')
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    test('with no row, each value is null', async () => {
        expect(await org()).toEqual(NONE)
    })

    test('a visitor gets the name, the logo and its crop, and no other value', async () => {
        const headers = { 'Content-Type': 'image/png', 'X-File-Name': 'logo' }
        const uploaded = await owner.fetch('/api/files', { method: 'POST', headers, body: PNG })
        const { id: logo } = (await uploaded.json()) as { id: string }
        const row = { name: 'Harbor Dental', logo, logo_crop: CROP, brand_color: '#1e40af' }
        await insert(owner, 'core/org_branding', { id: ORG_ROW_ID, ...row })
        // `toEqual`: the color must not be there
        const found = await org()
        expect(found).toEqual({
            name: 'Harbor Dental',
            logoUrl: `/api/files/${logo}`,
            logoCrop: CROP,
        })
        expect((await server.fetch(String(found.logoUrl))).status).toBe(200)
    })

    test('a row that cannot be read gives null values and one line in the log', async () => {
        breakBranding(directory, RENAME_TABLE)
        expect(await org()).toEqual(NONE)
        const lines = (error: string) =>
            linesOf(directory, 'core.branding', 'branding_unreadable', error)
        await untilPasses(() => expect(lines('no such table')).toHaveLength(1))
        // A last read with a line of its own: a second line of the first one is before that in the log
        breakBranding(directory, RENAME_COLUMN)
        expect(await org()).toEqual(NONE)
        await untilPasses(() => expect(lines('no such column')).toHaveLength(1))
        expect(lines('no such table')).toHaveLength(1)
    })
})

/** Adds the setting `newSetting` to the manifest of core in the copy. */
function addSetting(app: ScratchApp): void {
    const manifest = join(app.dir, 'packages/core/manifest.ts')
    const text = readFileSync(manifest, 'utf8')
    const added = text.replace(
        'config: {',
        "config: { newSetting: { type: 'string', default: 'private-default', description: 'New' },"
    )
    expect(added).not.toBe(text)
    writeFileSync(manifest, added)
}

describe('with a new setting of core', () => {
    let app: ScratchApp
    let server: TestServer
    beforeAll(async () => {
        app = makeScratchApp({})
        addSetting(app)
        addPage(app)
        const settings = { FERROBASE_PKG_CORE_NEW_SETTING: 'private-value' }
        server = await withSettings(settings, () =>
            startServer({ app: app.dir, env: 'test', binary: app.binary })
        )
    })
    afterAll(async () => {
        await server?.stop()
        app?.remove()
    })

    test('the answer does not have it', async () => {
        expect(await (await server.fetch(PATH)).json()).toEqual(DEFAULTS)
    })
})
