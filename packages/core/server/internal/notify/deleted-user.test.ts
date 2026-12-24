import { appendFileSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { settleJobs, startWithJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// `offboardNotifications` in the delete of a user. The package `widgets` calls it from its `hooks.offboard`: a package can
// have only one, and the one of core does more than this.

const SCHEMA = `
import { collection, defineSchema, text } from '@ferrobase/client/schema'
export default defineSchema({ notes: collection({ fields: { title: text() } }) })
`

// The build refuses an internal module of core in a feature. The packages of an app share the globals
const PROBE = `
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'

globalThis.offboardNotifications = offboardNotifications
`

const SERVER = `
import { hooks, reject, routes } from 'ferrobase:server'

const { offboardNotifications } = globalThis

hooks.offboard(async context => {
    await offboardNotifications(context)
    // After the call, so the refusal must take its work back
    if (context.options.isRefused) throw reject('not_now', 'Not now.')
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
/** The most operations of one batch. */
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

/** Without the `after` hook of core, which makes the same job: a test must fail when the function does nothing. */
function removeAfterHook({ dir }: ScratchApp) {
    const file = join(dir, 'packages/core/server/internal/notify/deleted-user.ts')
    const text = readFileSync(file, 'utf8')
    const start = text.indexOf('\nhooks.after(')
    if (start === -1) throw new Error(`${file} has no after hook`)
    writeFileSync(file, text.slice(0, start))
}

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    removeAfterHook(app)
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'internal/notify/probe.ts'), PROBE)
    appendFileSync(join(core, 'index.ts'), "import './internal/notify/probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    directory = mkdtempSync(join(tmpdir(), 'tinycld-offboard-'))
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startWithJobs(() =>
            startServer({ app: app.dir, binary: app.binary, env: 'test' })
        )
    } finally {
        vi.unstubAllEnvs()
    }
    copyEachJob()
    manager = await server.signIn({ role: 'owner' })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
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
        const answer = await server.fetch('/api/widgets/notifications', { method: 'POST', body })
        expect(await answer.text()).toBe('null')
    }
}

/** A member with one unread and one read notification. */
async function makeMember() {
    const member = await server.signIn({ role: 'member' })
    await notify(member, ['Unread'], false)
    await notify(member, ['Read'], true)
    return member
}

async function titlesOf({ id }: SignedIn): Promise<string[]> {
    const answer = await server.fetch(`/api/widgets/titles/${id}`)
    expect(answer.status).toBe(200)
    return answer.json()
}

/** Gives the answer after the work of all jobs. */
async function remove(by: SignedIn, path: string, options = {}) {
    const answer = await by.fetch(`/api/auth/${path}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ options }),
    })
    const text = await answer.text()
    await settleJobs(server)
    return { status: answer.status, text }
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
