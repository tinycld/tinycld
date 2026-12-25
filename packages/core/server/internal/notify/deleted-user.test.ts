import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { settleJobs, startWithJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// `offboardNotifications`, which the `hooks.offboard` of core calls in the delete of a user.

const SCHEMA = `
import { collection, defineSchema, text } from '@ferrobase/client/schema'
export default defineSchema({ notes: collection({ fields: { title: text() } }) })
`

const SERVER = `
import { hooks, reject, routes } from 'ferrobase:server'

// It runs after the hook of core, so the refusal must take the job back
hooks.offboard(({ options }) => {
    if (options.isRefused) throw reject('not_now', 'Not now.')
})

const open = { public: true }
routes.post('/notifications', async (request, { admin: { db } }) => {
    const records = await request.json()
    await db.batch(records.map(record => ({ create: 'core/notifications', record })))
    return Response.json(null)
}, open)
routes.get('/titles/:user', async (_request, { params, admin: { db } }) => {
    const rows = await db.find('core/notifications', { where: { user: { _eq: params.user } } })
    return Response.json(rows.map(({ title }) => title).sort())
}, open)
`

/** More than two pages of the job. */
const MANY = 250
/** How many notifications one request of this test makes. */
const BATCH = 100

let app: ScratchApp
let server: TestServer
let manager: SignedIn
/** The server makes its data directory there. */
let directory: string

function withDatabase<Result>(run: (database: DatabaseSync) => Result): Result {
    const [path] = globSync(join(directory, '*/*/db/data.sqlite'))
    if (path === undefined) throw new Error(`the server has no database below ${directory}`)
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        return run(database)
    } finally {
        database.close()
    }
}

/**
 * Ferrobase deletes the row of a job that is done, so an empty table does not say that there was no job. The trigger
 * writes in the transaction of the enqueue: a copy is there for each job that was committed, and for no other.
 */
const copyEachJob = () =>
    withDatabase(database =>
        database.exec(`
            CREATE TABLE committed_jobs (name TEXT, payload TEXT);
            CREATE TRIGGER copy_job AFTER INSERT ON _jobs
            BEGIN INSERT INTO committed_jobs VALUES (NEW.name, NEW.payload); END;
        `)
    )

const jobsFor = ({ id }: SignedIn) =>
    withDatabase(database =>
        database
            .prepare("SELECT payload FROM committed_jobs WHERE name = 'core.notify.deleted_user'")
            .all()
            .filter(({ payload }) => String(payload).includes(id))
    )

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    directory = mkdtempSync(join(tmpdir(), 'tinycld-offboard-'))
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startWithJobs(() =>
            startWithLog(directory, binary => startServer({ app: app.dir, binary, env: 'test' }))
        )
    } finally {
        vi.unstubAllEnvs()
    }
    copyEachJob()
    manager = await signIn('owner')
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

const signIn = (role: 'owner' | 'member') => withLog(server, () => server.signIn({ role }))

/** The answer and its text. A 5xx is an error, with the log of the call. */
const answerOf = (request: () => Promise<Response>) =>
    withLog(server, async () => {
        const answer = await request()
        const { status } = answer
        const text = await answer.text()
        if (status >= 500) throw new Error(text)
        return { status, text }
    })

async function notify({ id: user }: SignedIn, titles: string[], is_read: boolean) {
    const records = titles.map(title => ({
        id: newId(),
        user,
        package: 'widgets',
        type: 'widgets_ready',
        title,
        is_read,
        is_dismissed: false,
        created_at: Date.now(),
    }))
    for (let start = 0; start < records.length; start += BATCH) {
        const body = JSON.stringify(records.slice(start, start + BATCH))
        const { text } = await answerOf(() =>
            server.fetch('/api/widgets/notifications', { method: 'POST', body })
        )
        expect(text).toBe('null')
    }
}

/** A member with one unread and one read notification. */
async function makeMember() {
    const member = await signIn('member')
    await notify(member, ['Unread'], false)
    await notify(member, ['Read'], true)
    return member
}

async function titlesOf({ id }: SignedIn): Promise<string[]> {
    const { status, text } = await answerOf(() => server.fetch(`/api/widgets/titles/${id}`))
    expect(status, text).toBe(200)
    return JSON.parse(text)
}

const askToRemove = (by: SignedIn, path: string, options = {}) =>
    answerOf(() =>
        by.fetch(`/api/auth/${path}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ options }),
        })
    )

/** Gives the answer after the work of all jobs. */
async function remove(by: SignedIn, path: string, options = {}) {
    const answer = await askToRemove(by, path, options)
    await withLog(server, () => settleJobs(server))
    return answer
}

test('a delete by a manager deletes the unread notifications of that user only', async () => {
    const leaver = await makeMember()
    const other = await makeMember()
    const { status, text } = await remove(manager, `admin/users/${leaver.id}`)
    expect(status, text).toBe(200)
    expect(jobsFor(leaver)).toHaveLength(1)
    expect(await titlesOf(leaver)).toEqual(['Read'])
    expect(await titlesOf(other)).toEqual(['Read', 'Unread'])
})

test('a delete of the own account does the same', async () => {
    const leaver = await makeMember()
    const other = await makeMember()
    const { status, text } = await remove(leaver, 'me')
    expect(status, text).toBe(200)
    expect(jobsFor(leaver)).toHaveLength(1)
    expect(await titlesOf(leaver)).toEqual(['Read'])
    expect(await titlesOf(other)).toEqual(['Read', 'Unread'])
})

test('a dry run deletes nothing', async () => {
    const member = await makeMember()
    const { status, text } = await remove(manager, `admin/users/${member.id}?dryRun=true`)
    expect(status, text).toBe(200)
    expect(JSON.parse(text)).toMatchObject({ dryRun: true })
    expect(jobsFor(member)).toEqual([])
    expect(await titlesOf(member)).toEqual(['Read', 'Unread'])
})

test('a refused delete deletes nothing', async () => {
    const member = await makeMember()
    const { status, text } = await remove(manager, `admin/users/${member.id}`, { isRefused: true })
    expect(status, text).toBe(409)
    expect(text).toContain('offboard_refused')
    expect(jobsFor(member)).toEqual([])
    expect(await titlesOf(member)).toEqual(['Read', 'Unread'])
})

test('a user with many unread notifications can go, and all of them go', async () => {
    const leaver = await makeMember()
    const titles = Array.from({ length: MANY }, (_, index) => `Unread ${index}`)
    await notify(leaver, titles, false)
    expect(await titlesOf(leaver)).toHaveLength(MANY + 2)
    const { status, text } = await remove(manager, `admin/users/${leaver.id}`)
    expect(status, text).toBe(200)
    expect(await titlesOf(leaver)).toEqual(['Read'])
})

// The same case for the withdraw of a record is in `deliver.test.ts`
test('a run that ends in its third page leaves no unread notification for good', async () => {
    const leaver = await signIn('member')
    const titles = Array.from({ length: 500 }, (_, index) => `Unread ${index}`)
    await notify(leaver, titles, false)
    await notify(leaver, ['Read'], true)
    withDatabase(database =>
        database.exec(`CREATE TRIGGER cut_run BEFORE DELETE ON core_notifications
            WHEN (SELECT count(*) FROM core_notifications
                WHERE user = '${leaver.id}' AND title LIKE 'Unread%') = 300
            BEGIN SELECT RAISE(ABORT, 'cut in the third page'); END`)
    )
    try {
        const { status, text } = await askToRemove(manager, `admin/users/${leaver.id}`)
        expect(status, text).toBe(200)
        await withLog(server, async () => {
            await server.hooks.settled()
            await server.jobs.idle()
        })
        expect(await titlesOf(leaver)).toHaveLength(301)
    } finally {
        withDatabase(database => database.exec('DROP TRIGGER cut_run'))
    }
    await withLog(server, () => settleJobs(server, { expected: 'cut in the third page' }))
    expect(await titlesOf(leaver)).toEqual(['Read'])
})
