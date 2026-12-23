import {
    appendFileSync,
    chmodSync,
    globSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { notificationId } from '@tinycld/core/server/internal/notify/request'
import { denied, insert } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// The delivery in a real server, for a package that has its own jobs. A package cannot import core before G25 closes, so
// `widgets` gets the functions of core through a global: the packages of an app share the globals.

/** More users than two jobs can have. */
const CROWD = 90
/** More devices than the sends that one call can have open. */
const CROWD_DEVICES = 20
const PUSH = 'widgets.notify.push'
const MINUTE = 60_000

const PROBE = `
import { routes } from 'ferrobase:server'
import { bindNotifications, isMuted } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'

globalThis.coreNotify = { bindNotifications, isMuted, provideNotificationKinds }

const failed = { type: 'core.web_form.delivery_failed', title: 'A form failed' }
routes.post('/administrators', async (request, ctx) => {
    await notifyAdministrators(failed)
    return Response.json({})
}, { public: true })
`

const SCHEMA = `
import { and, collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    notes: collection({
        fields: { title: text(), reader: relation('users') },
        rules: { read: row => and(eq(row.reader, user.id)) },
    }),
})
`

const SERVER = `
import { can, hooks, jobs, kv, log, newId, push, routes } from 'ferrobase:server'
const { bindNotifications, isMuted, provideNotificationKinds } = globalThis.coreNotify

provideNotificationKinds('widgets', [
    {
        type: 'widgets_shared',
        package: 'widgets',
        access: 'record',
        isMutable: true,
        canRead: async (reader, { id }, db) => {
            // The transaction of a delivery has 1 s, and no timer works in it
            const end = (await kv.get('mode')) === 'slow-access' ? Date.now() + 2_000 : 0
            while (Date.now() < end) await db.get('widgets/notes', id)
            return (await db.get('widgets/notes', id)) !== null && can(reader, 'read', 'widgets/notes', { id })
        },
    },
    { type: 'widgets_ready', package: 'widgets', access: 'self', isMutable: true },
    { type: 'widgets_failed', package: 'widgets', access: 'administrators', isMutable: true },
    {
        type: 'widgets_breaks',
        package: 'widgets',
        access: 'record',
        isMutable: true,
        // The record names the user for whom the answer is an error
        canRead: async (reader, { id }) => {
            if (reader.id === id) throw new Error('no answer')
            return true
        },
    },
])

// The capture of the test server takes each push, so the failures of a service are here
const refusal = (code, message) => Object.assign(new Error(message), { code })
const answers = {
    down: () => ({ sent: 0, failed: 2, disabled: 0 }),
    half: () => ({ sent: 1, failed: 1, disabled: 0 }),
    error: () => { throw refusal('unavailable_here', 'no devices now') },
    limited: () => { throw refusal('rate_limited', 'too many') },
    invalid: () => { throw refusal('invalid_request', 'bad') },
    // The service has the push at once, and its answer comes later than the limit of core
    slow: async options => {
        const answer = await push.send(options)
        await new Promise(done => setTimeout(done, 9_000))
        return answer
    },
}
const service = {
    async send(options) {
        const mode = await kv.get('mode')
        await kv.set('sends:' + newId(), true)
        // The mode is of each user, or of one: 'down:<id>'
        const [name, only = options.users[0]] = (mode ?? '').split(':')
        return name === '' || only !== options.users[0] ? push.send(options) : answers[name](options)
    },
}
const { notifyUsers, notifyAdministrators, withdrawNotifications } = bindNotifications({ jobs, log, newId, push: service }, 'widgets')

const ofNote = id => ({ collection: 'widgets/notes', id })
const shared = note => ({ type: 'widgets_shared', title: note.title, body: 'Body of ' + note.title, path: '/a/widgets/' + note.id, record: ofNote(note.id) })

hooks.before('widgets/notes', 'create', async ({ record }) => {
    if (record.title.startsWith('before')) await notifyUsers([record.reader], { type: 'widgets_ready', title: record.title })
})
hooks.beforeCommit('widgets/notes', async ({ changes }) => {
    for (const { operation, id, record, old } of changes) {
        if (operation === 'create' && record.title.startsWith('hook')) await notifyUsers([record.reader], shared(record))
        if (operation === 'create' && record.title.startsWith('admins')) await notifyAdministrators({ type: 'widgets_failed', title: record.title })
        if (operation === 'create' && record.title.startsWith('crowd')) {
            const users = Array.from({ length: 1000 }, () => newId())
            await notifyUsers([record.reader, ...users], shared(record))
        }
        if (operation === 'delete') await withdrawNotifications(ofNote(id))
        if (operation === 'update' && old.reader !== null && old.reader !== record.reader) {
            await withdrawNotifications(ofNote(id), [old.reader])
        }
    }
})

// A later Ferrobase runs an after hook again for the same commit
hooks.after('widgets/notes', 'create', async ({ record }) => {
    if (!record.title.startsWith('after')) return
    const key = 'note:' + record.id + ':' + record._version
    for (let run = 0; run < 2; run += 1) await notifyUsers([record.reader], shared(record), { key })
})

jobs.define('in-a-job', async ({ payload, db }) => {
    await db.transaction(async () => {
        await notifyUsers([payload.user], { type: 'widgets_ready', title: 'From a job' })
        if (payload.isBroken) throw new Error('the job fails')
    })
}, { attempts: 1 })

const answer = run => async (request, ctx) => {
    try {
        return Response.json((await run(await request.json(), ctx.admin.db)) ?? {})
    } catch (error) {
        return Response.json({ error: error.message }, { status: 400 })
    }
}
const post = (path, run) => routes.post(path, answer(run), { public: true })

post('/notify', ({ users, request, options }) => notifyUsers(users, request, options))
post('/enqueue', async ({ name, payload }) => void (await jobs.enqueue(name, payload)))
post('/create', ({ address, record }, db) => db.create(address, record))
post('/update', ({ address, id, set }, db) => db.update(address, id, set))
post('/delete', ({ address, id }, db) => db.delete(address, id))
post('/rows', ({ where }, db) => db.find('core/notifications', { where }))
post('/find', ({ address, where }, db) => db.find(address, { where }))
post('/muted', async ({ user, type }, db) => ({ isMuted: await isMuted(db, user, type) }))
post('/mode', async ({ mode }) => void (mode === null ? await kv.delete('mode') : await kv.set('mode', mode)))
post('/sends', async () => (await kv.list({ prefix: 'sends:' })).length)
post('/many', async ({ user, note, count }, db) => {
    const row = { ...ofNote(note), user, type: 'widgets_shared', package: 'widgets', title: 'One of many', is_read: false, is_dismissed: false, created_at: Date.now() }
    const { collection: record_collection, id: record_id, ...rest } = row
    for (let made = 0; made < count; made += 100) {
        await db.batch(Array.from({ length: 100 }, () => ({ create: 'core/notifications', record: { ...rest, record_collection, record_id } })))
    }
})
post('/note-that-fails', (record, db) => db.transaction(async tx => {
    await tx.create('widgets/notes', record)
    throw new Error('rolled back')
}))
`

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async () => {})
`

interface Notification {
    id: string
    user: string
    title: string
    type: string
    package: string
    is_read: boolean
}
interface Push {
    user: string
    payload: { android: { collapse_key: string }; data: Record<string, string> }
}

let app: ScratchApp
let server: TestServer
let directory: string
let owner: SignedIn
let admin: SignedIn
let member: SignedIn
let reader: SignedIn
let stranger: SignedIn
let disabledAdmin: SignedIn

/** Only `startServer` reads the lines of the server, so a script in the place of the binary also writes them to a file. */
function loggingBinary(binary: string) {
    const script = join(directory, 'server.sh')
    const log = join(directory, 'server.log')
    writeFileSync(script, `#!/bin/bash\nexec '${binary}' "$@" 2> >(tee -a '${log}' >&2)\n`)
    chmodSync(script, 0o755)
    return script
}
const serverLog = () => readFileSync(join(directory, 'server.log'), 'utf8')

const deviceToken = (user: SignedIn, index: number) => `${user.id}-${index}`

async function addDevices(user: SignedIn, count: number) {
    for (let index = 0; index < count; index += 1) {
        const answer = await user.fetch('/api/push/devices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                platform: 'android',
                environment: 'production',
                bundle: 'org.example.app',
                token: deviceToken(user, index),
            }),
        })
        expect(answer.ok, await answer.text()).toBe(true)
    }
}

async function post<Result = object>(path: string, body: object = {}): Promise<Result> {
    const answer = await server.fetch(`/api/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    const text = await answer.text()
    if (!answer.ok) throw new Error(text)
    return JSON.parse(text)
}

/** Each job that is due ran one time. One that failed waits for its next run, and nothing here waits for that. */
const dueJobsDone = async () => {
    await server.hooks.settled()
    await server.jobs.idle()
}
/** The texts of Ferrobase for the limit of a job, the limit of a transaction, and a queue that is full. */
const TIME_LIMITS = [
    'outcome="timeout"',
    'the server could not do this write in time',
    'the transaction has ended',
    'the call ended before its transaction began',
    'the server is busy',
]
// "the transaction has ended" also comes from a missing `await`. That defect is red here only when each run fails.
let checkedLines = 0
/** Only a limit of time is a good reason for a second run. Any other failure is a defect that a later run would hide. */
function checkFailedRuns(expected?: string) {
    const lines = serverLog().split('\n').slice(0, -1)
    const failed = lines
        .slice(checkedLines)
        .filter(line => line.includes('job_attempt_failed') && isRowJob(line))
    checkedLines = lines.length
    const isAllowed = (line: string) =>
        TIME_LIMITS.some(text => line.includes(text)) ||
        (expected !== undefined && line.includes(expected))
    const defect = failed.find(line => !isAllowed(line))
    if (defect !== undefined) throw new Error(defect)
}
/** On a busy machine a job can pass a limit, and runs again some seconds later. `pass` gets the time until such a run. */
async function rowJobsDone(pass: (ms: number) => Promise<unknown>, expected?: string) {
    await dueJobsDone()
    checkFailedRuns(expected)
    for (let next = nextRowJob(); next !== undefined; next = nextRowJob()) {
        await pass(Math.max(0, next - (await server.clock.advance(0))))
        await dueJobsDone()
        checkFailedRuns(expected)
    }
}
/** `expected` is a text of the failures that a test makes on purpose. */
const jobsDone = (expected?: string) => rowJobsDone(ms => server.clock.advance(ms), expected)
const jobsDoneInRealTime = () =>
    rowJobsDone(async ms => {
        // The wait after a second failure is 20 s, and a test has 30 s
        if (ms > 12_000) throw new Error('a job passed its limit of time two times')
        await new Promise(done => setTimeout(done, ms))
    })
const rowsOf = (user: { id: string }) =>
    post<Notification[]>('widgets/rows', { where: { user: { _eq: user.id } } })
const titlesOf = async (user: { id: string }) => (await rowsOf(user)).map(({ title }) => title)

function pushesTo(user: { id: string }): Push[] {
    const files = globSync(join(directory, '*/captured-push.jsonl'))
    const lines = files.flatMap(file => readFileSync(file, 'utf8').split('\n').filter(Boolean))
    return lines.map(line => JSON.parse(line) as Push).filter(push => push.user === user.id)
}

function waitingJobs(name: string): { payload: string; run_at: number }[] {
    const [path = ''] = globSync(join(directory, '*/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        const found = database.prepare(
            "SELECT payload, run_at FROM _jobs WHERE state = 'waiting' AND name = ?"
        )
        return found
            .all(name)
            .map(row => ({ payload: String(row.payload), run_at: Number(row.run_at) }))
    } finally {
        database.close()
    }
}

/** The jobs that write or delete rows. The pushes fail and wait on purpose in some tests. */
const ROW_JOBS = [
    'core.notify.deleted_user',
    ...['core', 'widgets'].flatMap(pkg =>
        ['administrators', 'deliver', 'withdraw'].map(name => `${pkg}.notify.${name}`)
    ),
]
const isRowJob = (line: string) => ROW_JOBS.some(name => line.includes(` name="${name}"`))
/** The time of the first one that waits. */
function nextRowJob(): number | undefined {
    const times = ROW_JOBS.flatMap(name => waitingJobs(name).map(({ run_at }) => run_at))
    return times.length === 0 ? undefined : Math.min(...times)
}

const makeNote = (title: string, user: SignedIn | null) =>
    post<{ id: string; title: string }>('widgets/create', {
        address: 'widgets/notes',
        record: { title, reader: user?.id ?? null },
    })
const about = (note: { id: string; title: string }) => ({
    type: 'widgets_shared',
    title: note.title,
    record: { collection: 'widgets/notes', id: note.id },
})
const ready = (title: string) => ({ type: 'widgets_ready', title })
const send = (users: string[], request: object, options?: object) =>
    post('widgets/notify', { users, request, options })
const enqueue = (name: string, payload: object) => post('widgets/enqueue', { name, payload })
const setMode = (mode: string | null) => post('widgets/mode', { mode })

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-notify-'))
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    const core = join(app.dir, 'packages/core')
    writeFileSync(join(core, 'seed.ts'), SEED)
    writeFileSync(join(core, 'server/internal/notify/probe.ts'), PROBE)
    appendFileSync(join(core, 'server/index.ts'), "import './internal/notify/probe'\n")
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    // The server makes its data directory here: the files of the push and the jobs are in it
    vi.stubEnv('TMPDIR', directory)
    // Without it, a test server writes only the warnings
    vi.stubEnv('RUST_LOG', 'info')
    server = await startServer({
        app: app.dir,
        binary: loggingBinary(app.binary),
        env: 'test',
    })
    vi.unstubAllEnvs()
    owner = await server.signIn({ role: 'owner' })
    admin = await server.signIn({ role: 'admin' })
    member = await server.signIn({ role: 'member' })
    reader = await server.signIn({ role: 'member' })
    stranger = await server.signIn({ role: 'member' })
    disabledAdmin = await server.signIn({ role: 'admin' })
    const answer = await owner.fetch(`/api/auth/admin/users/${disabledAdmin.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    expect(answer.ok, await answer.text()).toBe(true)
    await addDevices(reader, 1)
    await addDevices(stranger, 1)
    // The most that a user can have
    await addDevices(member, 20)
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => setMode(null))

// The first tests, because they need a clock that did not move: at this pin a hook does not see the new time, and it gives
// the withdraw the time of now.
describe('withdraw', () => {
    test('the rows of a user who loses the access, and no push after it', async () => {
        const note = await makeNote('Withdrawn', reader)
        await send([reader.id], about(note))
        await jobsDoneInRealTime()
        expect(await titlesOf(reader)).toContain('Withdrawn')
        const [row] = (await rowsOf(reader)).filter(({ title }) => title === 'Withdrawn')
        await post('widgets/update', {
            address: 'widgets/notes',
            id: note.id,
            set: { reader: stranger.id },
        })
        await jobsDoneInRealTime()
        expect(await titlesOf(reader)).not.toContain('Withdrawn')
        const before = pushesTo(reader).length
        await enqueue('widgets.notify.push', { ids: [row.id], until: Date.now() + 60 * MINUTE })
        await jobsDoneInRealTime()
        expect(pushesTo(reader)).toHaveLength(before)
    })

    test('all rows of a record that is gone, also when the job comes after it', async () => {
        const note = await makeNote('Deleted', reader)
        await send([reader.id], about(note))
        await jobsDoneInRealTime()
        const other = await makeNote('Not deleted', reader)
        await send([reader.id], about(other))
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await send([reader.id], about(note))
        await jobsDoneInRealTime()
        const titles = await titlesOf(reader)
        expect(titles).not.toContain('Deleted')
        expect(titles).toContain('Not deleted')
    })

    // A hook of the delete has 100 ms, and these rows need more
    test('a record with 5,000 notifications can go away', async () => {
        const note = await makeNote('Very known', stranger)
        await post('widgets/many', { user: stranger.id, note: note.id, count: 5000 })
        expect(await titlesOf(stranger)).toContain('One of many')
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
        await jobsDoneInRealTime()
        expect(await titlesOf(stranger)).not.toContain('One of many')
    })

    test('two withdraws of one record at one time do not fail', async () => {
        const note = await makeNote('Two times', stranger)
        await post('widgets/many', { user: stranger.id, note: note.id, count: 2000 })
        const record = { collection: 'widgets/notes', id: note.id }
        const payload = { record, userIds: null, until: Date.now() }
        await Promise.all([
            enqueue('widgets.notify.withdraw', payload),
            enqueue('widgets.notify.withdraw', payload),
        ])
        await jobsDoneInRealTime()
        expect(await titlesOf(stranger)).not.toContain('One of many')
    })

    test('the row of a later job stays', async () => {
        const note = await makeNote('Back again', reader)
        const until = Date.now()
        await new Promise(done => setTimeout(done, 5))
        await send([reader.id], about(note))
        await jobsDoneInRealTime()
        const record = { collection: 'widgets/notes', id: note.id }
        await enqueue('widgets.notify.withdraw', { record, userIds: [reader.id], until })
        await jobsDoneInRealTime()
        expect(await titlesOf(reader)).toContain('Back again')
    })
})

describe('the access', () => {
    test('a reader of the record gets a row and a push', async () => {
        const note = await makeNote('A plan', reader)
        await send([reader.id, reader.id], { ...about(note), path: '/a/widgets/1', body: 'Text' })
        await jobsDone()
        const found = (await rowsOf(reader)).filter(({ title }) => title === 'A plan')
        expect(found).toEqual([
            expect.objectContaining({
                type: 'widgets_shared',
                package: 'widgets',
                body: 'Text',
                path: '/a/widgets/1',
                record_collection: 'widgets/notes',
                record_id: note.id,
                is_read: false,
                is_dismissed: false,
            }),
        ])
        const [row] = found
        const pushes = pushesTo(reader).filter(push => push.payload.data.notification_id === row.id)
        expect(pushes).toHaveLength(1)
        expect(pushes[0].payload).toMatchObject({
            notification: { title: 'A plan', body: 'Text' },
            data: { path: '/a/widgets/1', user: reader.id },
            android: { collapse_key: row.id },
        })
    })

    test('a user without access gets nothing, and no log has the text', async () => {
        const note = await makeNote('Secret plan', reader)
        await send([stranger.id], about(note))
        await jobsDone()
        expect(await rowsOf(stranger)).toEqual([])
        expect(pushesTo(stranger)).toEqual([])
        expect(serverLog()).toContain(stranger.id)
        expect(serverLog()).not.toContain('Secret plan')
    })

    test('a disabled and an unknown user get nothing', async () => {
        await send([disabledAdmin.id, newId()], ready('For nobody'))
        await jobsDone()
        expect(await rowsOf(disabledAdmin)).toEqual([])
    })

    test('a deleted user gets nothing more, and a mention keeps the person', async () => {
        const manager = await server.signIn({ role: 'owner' })
        const leaver = await server.signIn({ role: 'member' })
        const change = async (request: { method: string; body?: string }) => {
            const answer = await manager.fetch(`/api/auth/admin/users/${leaver.id}`, {
                ...request,
                headers: { 'Content-Type': 'application/json' },
            })
            expect(answer.ok, await answer.text()).toBe(true)
        }
        const find = (address: string, where: object) =>
            post<object[]>('widgets/find', { address, where })
        await change({ method: 'PATCH', body: JSON.stringify({ name: 'Ann Leaver' }) })
        await addDevices(leaver, 1)
        await send([leaver.id], ready('Not read'))
        await send([leaver.id], ready('Read'))
        await jobsDone()
        const [read] = (await rowsOf(leaver)).filter(({ title }) => title === 'Read')
        await post('widgets/update', {
            address: 'core/notifications',
            id: read.id,
            set: { is_read: true },
        })
        await post('widgets/create', {
            address: 'core/comment_mentions',
            record: {
                comment_collection: 'widgets/comments',
                comment_id: 'c1',
                target_collection: 'widgets/notes',
                target_id: 'n1',
                mentioned_user: leaver.id,
                created_at: Date.now(),
            },
        })
        const pushes = pushesTo(leaver).length
        expect(pushes).toBe(2)

        await change({ method: 'DELETE' })
        await send([leaver.id], ready('Too late'))
        await jobsDone()
        expect(await titlesOf(leaver)).toEqual(['Read'])
        expect(pushesTo(leaver)).toHaveLength(pushes)
        expect(await find('core/comment_mentions', { mentioned_user: { _eq: leaver.id } })).toEqual(
            [expect.objectContaining({ comment_id: 'c1' })]
        )
        expect(await find('users', { id: { _eq: leaver.id } })).toEqual([
            expect.objectContaining({ name: 'Ann Leaver', deleted: true }),
        ])
        const before = await rowsOf(leaver)

        // The hook runs again for the same row. The late row shows that it did
        await post('widgets/create', {
            address: 'core/notifications',
            record: {
                user: leaver.id,
                package: 'widgets',
                type: 'widgets_ready',
                title: 'Late',
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        })
        for (const avatar_emoji of ['a', 'b']) {
            await post('widgets/update', { address: 'users', id: leaver.id, set: { avatar_emoji } })
        }
        await jobsDone()
        expect(await rowsOf(leaver)).toEqual(before)
        expect(pushesTo(leaver)).toHaveLength(pushes)
        expect(
            await find('core/comment_mentions', { mentioned_user: { _eq: leaver.id } })
        ).toHaveLength(1)
    })

    test('the push asks for the access again', async () => {
        // As when the user lost the access and the package did not withdraw the row
        const note = await makeNote('Not for you now', reader)
        const { id } = await post<{ id: string }>('widgets/create', {
            address: 'core/notifications',
            record: {
                user: stranger.id,
                package: 'widgets',
                type: 'widgets_shared',
                title: note.title,
                record_collection: 'widgets/notes',
                record_id: note.id,
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        })
        const push = async () => {
            await enqueue('widgets.notify.push', { ids: [id], until: Date.now() + 60 * MINUTE })
            await jobsDone()
            return pushesTo(stranger).length
        }
        expect(await push()).toBe(0)
        await post('widgets/update', {
            address: 'widgets/notes',
            id: note.id,
            set: { reader: stranger.id },
        })
        expect(await push()).toBe(1)
        await post('widgets/delete', { address: 'widgets/notes', id: note.id })
    })
})

describe('one time for each user', () => {
    const count = async (title: string) => {
        const rows = (await rowsOf(reader)).filter(row => row.title === title)
        const ids = rows.map(({ id }) => id)
        const pushes = pushesTo(reader).filter(({ payload }) =>
            ids.includes(payload.data.notification_id)
        )
        return { rows: rows.length, pushes: pushes.length }
    }

    test('a job that runs again writes no second row and sends no second push', async () => {
        const payload = { key: newId(), userIds: [reader.id], group: 0, request: ready('Again') }
        for (let run = 0; run < 2; run += 1) {
            await enqueue('widgets.notify.deliver', payload)
            await jobsDone()
        }
        expect(await count('Again')).toEqual({ rows: 1, pushes: 1 })
    })

    test('two calls with one key give one, and with no key two', async () => {
        const key = `test:${newId()}`
        await send([reader.id], ready('With a key'), { key })
        await send([reader.id, member.id], ready('With a key'), { key })
        await send([reader.id], ready('With no key'))
        await send([reader.id], ready('With no key'))
        await jobsDone()
        expect(await count('With a key')).toEqual({ rows: 1, pushes: 1 })
        expect(await titlesOf(member)).toContain('With a key')
        expect(await count('With no key')).toEqual({ rows: 2, pushes: 2 })
    })

    test('one event with two types gives one of each', async () => {
        const key = `test:${newId()}`
        const note = await makeNote('Two types', reader)
        for (let run = 0; run < 2; run += 1) {
            await send([reader.id], ready('Two types'), { key })
            await send([reader.id], about(note), { key })
        }
        await jobsDone()
        expect(await count('Two types')).toEqual({ rows: 2, pushes: 2 })
    })

    test('no other user can take the place of a notification', async () => {
        const key = `test:${newId()}`
        const id = await notificationId('widgets', key, 'widgets_ready', reader.id)
        const connection = await connectAs(server, stranger)
        const row = { id, user: stranger.id, type: 'x', package: 'x', title: 'x' }
        const stolen = { ...row, is_read: false, is_dismissed: false, created_at: 1 }
        try {
            await expect(
                insert({ id: stranger.id, connection }, 'core/notifications', stolen)
            ).rejects.toMatchObject(denied)
        } finally {
            connection.close()
        }
        await send([reader.id], ready('Not taken'), { key })
        await jobsDone()
        const [found] = (await rowsOf(reader)).filter(({ title }) => title === 'Not taken')
        expect(found.id).toBe(id)
    })

    test('an after hook that runs two times', async () => {
        await makeNote('after a create', reader)
        await jobsDone()
        expect(await count('after a create')).toEqual({ rows: 1, pushes: 1 })
    })
})

describe('the transaction of the caller', () => {
    test('a hook sends after the commit', async () => {
        await makeNote('hook of a create', reader)
        await jobsDone()
        expect(await titlesOf(reader)).toContain('hook of a create')
        await makeNote('before a create', reader)
        await jobsDone()
        expect(await titlesOf(reader)).toContain('before a create')
    })

    test('a hook sends to the administrators', async () => {
        await makeNote('admins of a create', member)
        await jobsDone()
        expect(await titlesOf(owner)).toContain('admins of a create')
        expect(await titlesOf(admin)).toContain('admins of a create')
        expect(await titlesOf(member)).not.toContain('admins of a create')
    })

    // All of these hooks have 100 ms together
    test('a hook sends to 1,001 users', async () => {
        await makeNote('crowd of a create', reader)
        await jobsDone()
        expect(await titlesOf(reader)).toContain('crowd of a create')
    })

    // As on a busy server
    test('a crowd whose first delivery passes its limit gets the row at the next run', async () => {
        await setMode('slow-access')
        await makeNote('crowd that waits', reader)
        await dueJobsDone()
        expect(await titlesOf(reader)).not.toContain('crowd that waits')
        await setMode(null)
        await jobsDone()
        expect(await titlesOf(reader)).toContain('crowd that waits')
    })

    test('a write that rolls back sends nothing', async () => {
        const record = { title: 'hook that rolls back', reader: reader.id }
        await expect(post('widgets/note-that-fails', record)).rejects.toThrow('rolled back')
        await jobsDone()
        expect(await titlesOf(reader)).not.toContain('hook that rolls back')
    })

    test('a transaction of a job sends, or not', async () => {
        await enqueue('in-a-job', { user: reader.id })
        await enqueue('in-a-job', { user: stranger.id, isBroken: true })
        await jobsDone()
        expect(await titlesOf(reader)).toContain('From a job')
        expect(await titlesOf(stranger)).not.toContain('From a job')
    })

    test('a wrong request throws at once', async () => {
        await expect(send([reader.id], { type: 'automation', title: 'x' })).rejects.toThrow(
            /'automation'/
        )
    })
})

describe('the switches', () => {
    const TYPE = 'core.web_form.delivery_failed'
    const typesOf = async (user: SignedIn) =>
        (await rowsOf(user)).map(({ type }) => type).filter(type => type === TYPE)
    const mute = (user: SignedIn, type: string) =>
        post('widgets/create', {
            address: 'core/user_preferences',
            record: {
                app: 'notifications',
                name: 'preferences',
                user: user.id,
                value: { [type]: false },
            },
        })

    test('administrators are the owner and the active admins', async () => {
        await post('core/administrators')
        await jobsDone()
        expect(await typesOf(owner)).toEqual([TYPE])
        expect(await typesOf(admin)).toEqual([TYPE])
        expect(await typesOf(member)).not.toContain(TYPE)
        expect(await typesOf(disabledAdmin)).toEqual([])
    })

    test('an empty list of users is no error', async () => {
        await send([], ready('For nobody'))
    })

    test('a type that one admin switched off still reaches the other', async () => {
        await mute(admin, TYPE)
        await post('core/administrators')
        await jobsDone()
        expect(await typesOf(owner)).toEqual([TYPE, TYPE])
        expect(await typesOf(admin)).toEqual([TYPE])
        const isMuted = (user: SignedIn, type: string) =>
            post('widgets/muted', { user: user.id, type })
        expect(await isMuted(admin, TYPE)).toEqual({ isMuted: true })
        expect(await isMuted(admin, 'automation')).toEqual({ isMuted: false })
        expect(await isMuted(owner, TYPE)).toEqual({ isMuted: false })
    })
})

// The tests from here move the clock by minutes, and the sessions of the users end then.

test('each user of a crowd gets one row and one push', async () => {
    const guests: SignedIn[] = []
    // A user of `signIn` has no password, whose hash takes time
    while (guests.length < CROWD) guests.push(await server.signIn({ role: 'guest' }))
    const [first, last] = [guests.slice(0, CROWD_DEVICES), guests.slice(-1)]
    for (const guest of [...first, ...last]) await addDevices(guest, 1)
    const pushCounts = (users: SignedIn[]) => users.map(user => pushesTo(user).length)
    await server.hooks.settled()
    const ids = guests.map(({ id }) => id)
    await send(ids, ready('For all'))
    await jobsDone()
    const rows = await post<Notification[]>('widgets/rows', {
        where: { title: { _eq: 'For all' } },
    })
    expect(rows.map(({ user }) => user).sort()).toEqual([...ids].sort())
    expect(pushCounts(first)).toEqual(first.map(() => 1))
    // The pushes of the later groups start later. This also shows that no other push waits for another attempt.
    await server.clock.advance(2_000)
    await jobsDone()
    expect(pushCounts([...first, ...last])).toEqual([...first, ...last].map(() => 1))
    expect(waitingJobs(PUSH)).toEqual([])
})

describe('a push that fails', () => {
    const sends = () => post<number>('widgets/sends')

    test.each(['down', 'error'])('tries again after: %s', async mode => {
        await setMode(mode)
        await send([reader.id], ready(`Service ${mode}`))
        await jobsDone()
        expect(await titlesOf(reader)).toContain(`Service ${mode}`)
        const before = pushesTo(reader).length
        expect(waitingJobs(PUSH)).toHaveLength(1)
        await setMode(null)
        await server.clock.advance(MINUTE)
        await jobsDone()
        expect(pushesTo(reader)).toHaveLength(before + 1)
        expect(waitingJobs(PUSH)).toEqual([])
    })

    const newPushes = async (users: SignedIn[], run: () => Promise<void>) => {
        const before = users.map(user => pushesTo(user).length)
        await run()
        return users.map((user, index) => pushesTo(user).length - before[index])
    }

    test('the push of one user fails, and the others get theirs one time', async () => {
        const users = [reader, stranger]
        await setMode(`down:${stranger.id}`)
        const first = async () => {
            await send(
                users.map(({ id }) => id),
                ready('One is down')
            )
            await jobsDone()
        }
        expect(await newPushes(users, first)).toEqual([1, 0])
        await setMode(null)
        const second = async () => {
            await server.clock.advance(MINUTE)
            await jobsDone()
        }
        expect(await newPushes(users, second)).toEqual([0, 1])
    })

    test('no answer about the access of one user, and the others get a row', async () => {
        const record = { collection: 'widgets/notes', id: stranger.id }
        await send([reader.id, stranger.id], { type: 'widgets_breaks', title: 'Breaks', record })
        await dueJobsDone()
        expect(await titlesOf(reader)).not.toContain('Breaks')
        // Also through the later runs of the one that has no answer, until its last one
        const later = () => jobsDone('no answer')
        expect(await newPushes([reader, stranger], later)).toEqual([1, 0])
        expect(await titlesOf(reader)).toContain('Breaks')
        expect(await titlesOf(stranger)).not.toContain('Breaks')
    })

    test.each(['half', 'invalid'])('does not try again after: %s', async mode => {
        await setMode(mode)
        await send([reader.id], ready(`Service ${mode}`))
        await jobsDone()
        expect(await titlesOf(reader)).toContain(`Service ${mode}`)
        expect(waitingJobs(PUSH)).toEqual([])
        const before = await sends()
        await server.clock.advance(MINUTE)
        await jobsDone()
        expect(await sends()).toBe(before)
    })

    // The server sends to at most 600 devices in a minute, and this user has 20
    test('waits when the server sends too many, and then sends the rest', async () => {
        await server.clock.advance(2 * MINUTE)
        const users = Array.from({ length: 31 }, () => member.id)
        for (const user of users) await send([user], ready('Many'))
        await jobsDone()
        const ids = (await rowsOf(member)).filter(row => row.title === 'Many').map(row => row.id)
        expect(ids).toHaveLength(31)
        const pushed = () =>
            new Set(
                pushesTo(member)
                    .map(({ payload }) => payload.data.notification_id)
                    .filter(id => ids.includes(id))
            ).size
        expect(pushed()).toBe(30)
        expect(waitingJobs(PUSH)).toHaveLength(1)
        await server.clock.advance(2 * MINUTE)
        await jobsDone()
        expect(pushed()).toBe(31)
        expect(waitingJobs(PUSH)).toEqual([])
    })

    test('stops to wait after one hour', async () => {
        await setMode('limited')
        await send([reader.id], ready('Too late'))
        await jobsDone()
        const [first] = waitingJobs(PUSH)
        await server.clock.advance(2 * MINUTE)
        await jobsDone()
        const [second] = waitingJobs(PUSH)
        expect(second.run_at).toBeGreaterThan(first.run_at)
        expect(second.payload).toBe(first.payload)
        await server.clock.advance(60 * MINUTE)
        await jobsDone()
        expect(waitingJobs(PUSH)).toEqual([])
        expect(serverLog()).toContain('this push is too old')
        expect(serverLog()).not.toContain('Too late')
    })

    // As after a stop of the server for a night
    test('an old push does not go out', async () => {
        await send([reader.id], ready('Of yesterday'))
        await jobsDone()
        const [row] = (await rowsOf(reader)).filter(({ title }) => title === 'Of yesterday')
        const before = await sends()
        await enqueue(PUSH, { ids: [row.id], until: Date.now() - 1 })
        await jobsDone()
        expect(await sends()).toBe(before)
    })

    // The device can have the push, and would sound again
    test('does not send again when the answer takes too long', async () => {
        const before = [await sends(), pushesTo(reader).length]
        await setMode('slow')
        await send([reader.id], ready('Slow'))
        await vi.waitFor(async () => expect(await sends()).toBe(before[0] + 1), 10_000)
        await vi.waitFor(() => expect(pushesTo(reader)).toHaveLength(before[1] + 1), 10_000)
        await server.clock.advance(8_500)
        await jobsDone()
        expect(waitingJobs(PUSH)).toEqual([])
        await setMode(null)
        await server.clock.advance(5 * MINUTE)
        await jobsDone()
        expect(await sends()).toBe(before[0] + 1)
        expect(pushesTo(reader)).toHaveLength(before[1] + 1)
        expect(serverLog()).toContain('the answer of the push took too long')
    })
})
