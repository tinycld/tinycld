import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const PATH = '/api/core/public-config'
const DSN = 'https://public@reports.test/7'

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
        expect(await answer.json()).toEqual({
            product: 'tinycld',
            sentryDsn: null,
            environment: 'production',
        })
    })
})

describe('with the settings of the operator', () => {
    let server: TestServer
    beforeAll(async () => {
        const settings = {
            FERROBASE_PKG_CORE_SENTRY_DSN: DSN,
            FERROBASE_PKG_CORE_ENVIRONMENT: 'staging',
        }
        server = await withSettings(settings, () => startCoreServer())
    })
    afterAll(() => server?.stop())

    test('the answer has them, and a signed-in user gets the same', async () => {
        const expected = { product: 'tinycld', sentryDsn: DSN, environment: 'staging' }
        expect(await (await server.fetch(PATH)).json()).toEqual(expected)
        const user = await server.signIn({ role: 'owner' })
        expect(await (await user.fetch(PATH)).json()).toEqual(expected)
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

/** A server also builds the web part of its app. The copy has none, and `uniwind` asks for a style sheet. */
function addPage(app: ScratchApp): void {
    const packageFile = join(app.dir, 'package.json')
    const { dependencies, ...rest } = JSON.parse(readFileSync(packageFile, 'utf8'))
    delete dependencies.uniwind
    writeFileSync(packageFile, JSON.stringify({ ...rest, dependencies }))
    mkdirSync(join(app.dir, 'app'))
    writeFileSync(join(app.dir, 'app/index.tsx'), 'export default () => null\n')
}

describe('with a new setting of core', () => {
    let app: ScratchApp
    let server: TestServer
    beforeAll(async () => {
        app = makeScratchApp({})
        addSetting(app)
        addPage(app)
        const settings = {
            FERROBASE_PKG_CORE_NEW_SETTING: 'private-value',
            FERROBASE_PKG_CORE_SEED_ANCHOR: '2027-03-01',
        }
        server = await withSettings(settings, () =>
            startServer({ app: app.dir, env: 'test', binary: app.binary })
        )
    })
    afterAll(async () => {
        await server?.stop()
        app?.remove()
    })

    test('the answer does not have it', async () => {
        expect(await (await server.fetch(PATH)).json()).toEqual({
            product: 'tinycld',
            sentryDsn: null,
            environment: 'production',
        })
    })
})
