import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const PATH = '/api/core/public-config'
const DSN = 'https://public@reports.test/7'
const DEFAULTS = {
    product: 'tinycld',
    sentryDsn: null,
    environment: 'production',
    privacyUrl: null,
    sourceUrl: null,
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
        }
        expect(await (await server.fetch(PATH)).json()).toEqual(expected)
        const user = await server.signIn({ role: 'owner' })
        expect(await (await user.fetch(PATH)).json()).toEqual(expected)
    })
})

describe('with addresses that are not https', () => {
    let server: TestServer
    let directory: string
    const logFile = () => join(directory, 'server.log')

    /** The harness does not give the log of a server, so this program writes it to a file and then is the server. */
    function serverWithLog(): string {
        const real = process.env.FERROBASE_BIN ?? resolve('../ferrobase/ferrobase')
        const program = join(directory, 'ferrobase')
        const text = `#!/bin/sh\nexec "${real}" "$@" 2>>"${logFile()}"\n`
        writeFileSync(program, text, { mode: 0o755 })
        return program
    }

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-public-config-'))
        const settings = {
            FERROBASE_BIN: serverWithLog(),
            FERROBASE_PKG_CORE_PRIVACY_URL: 'http://legal.example.com/privacy',
            FERROBASE_PKG_CORE_SOURCE_URL: 'javascript:alert(1)//https://code.example.com',
        }
        server = await withSettings(settings, () => startCoreServer())
    })
    afterAll(async () => {
        await server?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    test('the answer has none, and the log names each one time', async () => {
        for (let count = 0; count < 3; count++) {
            expect(await (await server.fetch(PATH)).json()).toEqual(DEFAULTS)
        }
        const linesOf = (key: string) =>
            readFileSync(logFile(), 'utf8')
                .split('\n')
                .filter(line => line.includes('core.public-config') && line.includes(key))
        await vi.waitFor(() => {
            expect(linesOf('privacyUrl')).toHaveLength(1)
            expect(linesOf('sourceUrl')).toHaveLength(1)
        })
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
