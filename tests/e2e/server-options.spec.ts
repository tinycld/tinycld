// The options `serverSettings` and `serverEnv` of the harness, with which a spec of a package gives the settings that a
// peer needs to be active. Settings of core show them here: the operator list has each key with the source of its value.
import type { OperatorSetting } from '@ferrobase/client/operator'
import { expect, type TestServer, test } from './harness/test'
import { TEST_USER_EMAIL } from './helpers'

const SEATS = 'pkg.core.maxUsers'
const LIMIT = 'pkg.core.orgStorageLimitBytes'
const LIMIT_ENV = 'FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES'

test.use({ serverSettings: { [SEATS]: '40' }, serverEnv: { [LIMIT_ENV]: '5000000' } })

const OF_THIS_SPEC = [
    { key: SEATS, value: 40, source: 'flag' },
    { key: LIMIT, value: 5_000_000, source: 'env' },
]

async function settingsOfThisSpec(server: TestServer) {
    const owner = await server.signInAs(TEST_USER_EMAIL)
    const answer = await owner.fetch('/api/ferrobase/v1/operator/settings')
    const { keys } = (await answer.json()) as { keys: OperatorSetting[] }
    return keys
        .filter(({ key }) => key === SEATS || key === LIMIT)
        .map(({ key, value, source }) => ({ key, value, source }))
}

test('the server of the worker and a further server get them', async ({
    server,
    startSecondServer,
}) => {
    expect(await settingsOfThisSpec(server)).toEqual(OF_THIS_SPEC)
    expect(await settingsOfThisSpec(await startSecondServer())).toEqual(OF_THIS_SPEC)
    // Else a later server of this worker would get it too
    expect(process.env[LIMIT_ENV]).toBeUndefined()
})
