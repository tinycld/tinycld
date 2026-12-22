import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { makeScratchApp } from '@tinycld/core/server/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'

const PATH = '/api/core/public-config'
const DSN = 'https://public@reports.test/7'

afterEach(() => {
    vi.unstubAllEnvs()
})

/** The settings of a test server come from the environment of the process that starts it. */
async function serverWith(settings: Record<string, string>): Promise<TestServer> {
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
    const server = await startCoreServer()
    onTestFinished(() => server.stop())
    return server
}

test('with no setting the answer has the defaults, and it needs no session', async () => {
    const server = await serverWith({})
    const answer = await server.fetch(PATH)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({
        product: 'tinycld',
        sentryDsn: null,
        environment: 'production',
    })
})

test('the answer has the settings of the operator', async () => {
    const server = await serverWith({
        FERROBASE_PKG_CORE_SENTRY_DSN: DSN,
        FERROBASE_PKG_CORE_ENVIRONMENT: 'staging',
    })
    const expected = { product: 'tinycld', sentryDsn: DSN, environment: 'staging' }
    expect(await (await server.fetch(PATH)).json()).toEqual(expected)
    // A signed-in user gets the same: the answer has nothing of a user
    const user = await server.signIn({ role: 'owner' })
    expect(await (await user.fetch(PATH)).json()).toEqual(expected)
})

test('a new setting of core does not appear in the answer', async () => {
    const app = makeScratchApp({})
    onTestFinished(app.remove)
    const manifest = join(app.dir, 'packages/core/manifest.ts')
    const text = readFileSync(manifest, 'utf8')
    const added = text.replace(
        'config: {',
        "config: { newSetting: { type: 'string', default: 'private-default', description: 'New' },"
    )
    expect(added).not.toBe(text)
    writeFileSync(manifest, added)
    // A server also builds the web part of its app. The copy has none, and `uniwind` asks for a style sheet.
    const packageFile = join(app.dir, 'package.json')
    const { dependencies, ...rest } = JSON.parse(readFileSync(packageFile, 'utf8'))
    delete dependencies.uniwind
    writeFileSync(packageFile, JSON.stringify({ ...rest, dependencies }))
    mkdirSync(join(app.dir, 'app'))
    writeFileSync(join(app.dir, 'app/index.tsx'), 'export default () => null\n')

    vi.stubEnv('FERROBASE_PKG_CORE_NEW_SETTING', 'private-value')
    vi.stubEnv('FERROBASE_PKG_CORE_SEED_ANCHOR', '2027-03-01')
    const server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    onTestFinished(() => server.stop())
    expect(await (await server.fetch(PATH)).json()).toEqual({
        product: 'tinycld',
        sentryDsn: null,
        environment: 'production',
    })
})
