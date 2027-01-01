// The job that `upgrades.resultJob` of the app names. A test server runs no automatic update, so a route that only the
// copy of the app has gives the job its payload, as Ferrobase does (README of Ferrobase, "Automatic upgrades").
import { startServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    changeCore,
    makeScratchApp,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const PROBE = `routes.post('/probe/result', async request => {
    await jobs.enqueue('upgrade-result', await request.json())
    return Response.json(true)
}, { public: true })

`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    changeCore(app, 'upgrades/index.ts', [
        [
            "import { jobs, log } from 'ferrobase:server'",
            "import { jobs, log, routes } from 'ferrobase:server'",
        ],
        ['jobs.define(', `${PROBE}jobs.define(`],
    ])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, env: 'test', binary: app.binary })
    )
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

async function give(payload: Record<string, unknown>) {
    const response = await server.fetch('/api/core/probe/result', {
        method: 'POST',
        body: JSON.stringify(payload),
    })
    expect(response.status).toBe(200)
    await settleJobs(server)
}

const noticesOf = async (user: SignedInClient) =>
    (await rows(user, 'core/notifications')).filter(row => row.type === 'core.upgrade_result')

test('the app names the job of core that gets the result', async () => {
    const response = await owner.fetch('/api/ferrobase/v1/operator/settings')
    const { keys } = await response.json()
    const entry = keys.find(({ key }: { key: string }) => key === 'upgrades.resultJob')
    expect(entry.value).toBe('core.upgrade-result')
})

test('a failed update makes one notice for an owner and an admin, also when it comes twice', async () => {
    const payload = {
        runId: 'run1',
        state: 'failed',
        code: 'hook_timeout',
        packages: [{ name: 'crm', from: '1.0.0', to: '1.1.0' }],
        wayBack: { kind: 'notNeeded' },
    }
    await give(payload)
    await give(payload)
    const title = 'An automatic update of apps failed'
    const notices = await noticesOf(owner)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ title, path: '/a/settings/updates' })
    // Only an owner can open that page, so the notice of an admin leads nowhere
    const ofAdmin = await noticesOf(admin)
    expect(ofAdmin).toHaveLength(1)
    expect(ofAdmin[0]).toMatchObject({ title, path: null })
    expect(await noticesOf(member)).toEqual([])
})
