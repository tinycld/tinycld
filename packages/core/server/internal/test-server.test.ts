import { type SignedIn, startServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SERVER = `
import { jobs, kv, routes } from 'ferrobase:server'

jobs.define('widgets.work', async ({ payload: { name, failures, error }, job }) => {
    await kv.set(name, job.attempt)
    if (job.attempt <= failures) throw new Error(error)
    if (name === 'parent') await jobs.enqueue('widgets.work', { name: 'child', failures: 1, error })
})

routes.post('/start', async request => {
    const { delay, ...payload } = await request.json()
    await jobs.enqueue('widgets.work', payload, { delay })
    return Response.json(null)
})
routes.get('/runs/:name', async (_request, { params }) => Response.json(await kv.get(params.name)))
`

// Ferrobase gives this text when a transaction passes its limit of 1 s
const TIME_LIMIT = 'the transaction has ended'

let app: ScratchApp
let server: TestServer
let user: SignedIn

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    user = await server.signIn()
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function start(name: string, values: object = {}) {
    const body = JSON.stringify({ name, failures: 0, error: TIME_LIMIT, ...values })
    const answer = await user.fetch('/api/widgets/start', { method: 'POST', body })
    expect(answer.ok, await answer.text()).toBe(true)
}

/** The number of times that the job ran, or null. */
const runsOf = async (name: string) => (await user.fetch(`/api/widgets/runs/${name}`)).json()
const now = () => server.clock.advance(0)

test('a job that failed gets its next tries, and `idle` does not wait for them', async () => {
    await start('one failure', { failures: 1 })
    await server.jobs.idle()
    expect(await runsOf('one failure')).toBe(1)
    await settleJobs(server)
    expect(await runsOf('one failure')).toBe(2)

    await start('four failures', { failures: 4 })
    await settleJobs(server)
    expect(await runsOf('four failures')).toBe(5)
})

test('a job that a second try makes gets its tries too', async () => {
    await start('parent', { failures: 1 })
    await settleJobs(server)
    expect(await runsOf('child')).toBe(2)
})

test('the clock moves only for a next try, and a job with a delay stays', async () => {
    const before = [Date.now(), await now()]
    await start('late', { delay: 60 * 60_000 })
    await start('no failure')
    await settleJobs(server)
    const after = [Date.now(), await now()]
    expect(await runsOf('no failure')).toBe(1)
    expect(await runsOf('late')).toBeNull()
    // The time of the system passes in both
    expect(after[1] - before[1]).toBeLessThan(after[0] - before[0] + 1_000)
})

test('an error that is no limit of time fails the test, but not one that it expects', async () => {
    await start('a defect', { failures: 1, error: 'null has no name' })
    await expect(settleJobs(server)).rejects.toThrow(/widgets\.work.*null has no name/)
    await settleJobs(server, { expected: 'has no name' })
    expect(await runsOf('a defect')).toBe(2)
})

test('a server that `startWithJobs` did not start is refused', async () => {
    await expect(settleJobs({ ...server })).rejects.toThrow('startWithJobs')
})
