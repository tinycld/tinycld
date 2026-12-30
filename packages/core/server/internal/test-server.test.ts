import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    checkJobsTable,
    isLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SERVER = `
import { hooks, jobs, kv, routes } from 'ferrobase:server'

jobs.define('widgets.work', async ({ payload: { name, failures, error }, job, db }) => {
    await kv.set(name, job.attempt)
    if (job.attempt <= failures) throw new Error(error)
    if (name === 'parent') await jobs.enqueue('widgets.work', { name: 'child', failures: 1, error })
    if (name === 'endless') await jobs.enqueue('widgets.work', { name, failures, error })
    if (name === 'writer') {
        const [user] = await db.find('users', { limit: 1 })
        await db.update('users', user.id, { name: 'by the writer' })
    }
})
hooks.after('users', 'update', async ({ record }) => {
    if (record.name !== 'by the writer') return
    // The job of the write is at its end before this
    await new Promise(resolve => setTimeout(resolve, 200))
    await jobs.enqueue('widgets.work', { name: 'of the hook', failures: 0 })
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

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function start(name: string, values: object = {}) {
    const body = JSON.stringify({ name, failures: 0, error: TIME_LIMIT, ...values })
    const answer = await (await freshUser()).fetch('/api/widgets/start', { method: 'POST', body })
    expect(answer.ok, await answer.text()).toBe(true)
}

/** A new session: a test before can have moved the clock of the server past the end of an access token. */
const freshUser = () => server.signIn()

/** The number of times that the job ran, or null. */
const runsOf = async (name: string) =>
    (await (await freshUser()).fetch(`/api/widgets/runs/${name}`)).json()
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

test('a job that a hook of another job makes is done too', async () => {
    await start('writer')
    await settleJobs(server)
    expect(await runsOf('of the hook')).toBe(1)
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

    await settleJobs(server, { delayed: 'widgets.other' })
    expect(await runsOf('late')).toBeNull()
    await settleJobs(server, { delayed: 'widgets.work' })
    expect(await runsOf('late')).toBe(1)
})

test('an error that is no limit of time fails the test, but not one that it expects', async () => {
    await start('a defect', { failures: 1, error: 'null has no name' })
    await expect(settleJobs(server)).rejects.toThrow(/widgets\.work.*null has no name/)
    await settleJobs(server, { expected: 'has no name' })
    expect(await runsOf('a defect')).toBe(2)
})

test('a job with no more tries fails the test one time, also at a limit of time', async () => {
    await start('lost', { failures: 5 })
    await expect(settleJobs(server)).rejects.toThrow(
        /widgets\.work failed and has no more tries: the transaction has ended/
    )
    await settleJobs(server)

    await start('lost on purpose', { failures: 5, error: 'no more' })
    await settleJobs(server, { expected: error => error.startsWith('no more') })
    expect(await runsOf('lost on purpose')).toBe(5)
})

test.each([
    'FerrobaseError: no write runtime was free in time for the hooks of this transaction',
    'the server stopped this read; send it again',
    'runtime_recreated: thread_abandoned',
    'the webhook source probe failed: FerrobaseError hook_timeout',
])('a busy machine can give: %s', text => {
    expect(isLimitOfTime(text)).toBe(true)
})

test('the limit of core for the function of a package gets the next tries, and is a defect after the last', async () => {
    const error = await withinTime(1, () => new Promise(() => {})).catch(String)
    await start('slow package', { failures: 1, error })
    await settleJobs(server)
    expect(await runsOf('slow package')).toBe(2)

    await start('always slow package', { failures: 5, error })
    await expect(settleJobs(server)).rejects.toThrow(
        /widgets\.work failed and has no more tries: .*The work took too long/
    )
    expect(await runsOf('always slow package')).toBe(5)
})

const COLUMNS = 'id, name, error, run_at, attempts'
const STATE = "state TEXT CHECK (state IN ('waiting', 'running', 'failed', 'replaced'))"
test.each([
    ['the known form', `CREATE TABLE _jobs (${COLUMNS}, ${STATE})`, null],
    ['no table', 'CREATE TABLE _work (id)', 'Missing columns: id,name'],
    [
        'another name of a column',
        `CREATE TABLE _jobs (${COLUMNS.replace('attempts', 'tries')}, ${STATE})`,
        'Missing columns: attempts',
    ],
    [
        'a new state',
        `CREATE TABLE _jobs (${COLUMNS}, ${STATE.replace("'failed'", "'failed', 'paused'")})`,
        'States: failed,paused,replaced',
    ],
    ['no list of the states', `CREATE TABLE _jobs (${COLUMNS}, state)`, 'States: none'],
])('the table of the jobs of Ferrobase, with %s', (_what, sql, problem) => {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-jobs-table-'))
    try {
        const path = join(directory, 'data.sqlite')
        const database = new DatabaseSync(path)
        database.exec(sql)
        database.close()
        if (problem === null) return checkJobsTable(path)
        expect(() => checkJobsTable(path)).toThrow('Ferrobase changed its table `_jobs`')
        expect(() => checkJobsTable(path)).toThrow(problem)
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
})

test('a server that `startWithJobs` did not start is refused', async () => {
    await expect(settleJobs({ ...server })).rejects.toThrow('startWithJobs')
})

// The last one: its jobs go on until the server stops
test('jobs with no end get an error that names them', async () => {
    await start('endless', { failures: 1 })
    await expect(settleJobs(server, { rounds: 5 })).rejects.toThrow(
        /no end after 5 rounds: widgets\.work failed: the transaction has ended/
    )
})
