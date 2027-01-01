// For the server tests of web forms: a published form, what its page sends, and what the server holds.
import { appendFileSync, globSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { UPLOAD_LEASE_RENEW_MS } from '@tinycld/core/server/internal/forms/web/limits'
import { insert, rows, type SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { startWithJobs, type TestServer } from '@tinycld/core/server/internal/test-server'
import { vi } from 'vitest'

// A hook that refuses the row of one file, so that a test can make the transaction of a submit fail. A route that
// counts many requests of a limit in one, so that a test of its edge needs only two real requests. A route that stores
// many files with their tickets in one, for a test that needs them for a submit. A route that counts the open uploads
// of a form. And a route that holds the writer, so that a test can make two requests overlap. For the delete of old
// submissions: a route that makes many of them with a date of the test, a route that deletes the old ones of a given
// time, and a hook that refuses, slows or times out the delete of a row by the start of its client id.
const PROBE = `
import { files, hooks, jobs, kv, reject, routes, tokens } from 'ferrobase:server'
import { findTrigger } from './internal/automation/entries'
import {
    byteCost,
    NETWORK_UPLOAD_BYTES,
    NETWORK_TRIES,
    NETWORK_UPLOADS,
    SUBMITS,
    TRIES,
    UPLOAD_BYTES,
    UPLOAD_LEASE_RENEW_MS,
    UPLOADS,
} from './internal/forms/web/limits'
import { allowNetwork } from './internal/forms/web/requests'
import { prune } from './internal/forms/web/retention'
import { takePlaces } from './internal/forms/web/upload-places'
import { lookAtRows } from './internal/forms/web/retention-check'
import { makeTicket } from './internal/forms/web/ticket'
import { allowRequest } from './rate-limit'

hooks.before('core/form_submission_files', 'create', ({ record }) => {
    if (record.name === 'fail.pdf') throw reject('probe_failure', 'The probe refuses this file.')
})

const burn = ms => {
    const end = Date.now() + ms
    while (Date.now() < end);
}

hooks.before('core/form_submissions', 'delete', async ({ record }) => {
    const { client_id } = record
    if (client_id.startsWith('stuck')) throw reject('probe_failure', 'The probe keeps this row.')
    // The server ends it with \`hook_timeout\` at the 100 ms of the hook. They are CPU time: work for a fixed time of the
    // clock can pass on a busy machine, so this has no end of its own
    if (client_id.startsWith('heavy') && (await kv.get('probe:heavy'))) for (;;);
    if (!client_id.startsWith('slow')) return
    const slow = await kv.get('probe:slow')
    if (slow === null) return
    // Slow for a time from the first delete, not for a count of rows: a busy machine then does less of this work
    const until = slow.until ?? Date.now() + slow.forMs
    if (slow.until === undefined) await kv.set('probe:slow', { ...slow, until })
    // Well below the 100 ms of the hook
    if (Date.now() < until) burn(40)
})

routes.post('/probe/set', async request => {
    const { key, value } = await request.json()
    await kv.set(key, value)
    return Response.json(true)
}, { public: true })

/** What \`prune\` uses of \`db\`, with another delete. */
const withDelete = (real, remove) => ({
    get: (collection, id) => real.get(collection, id),
    aggregate: (collection, query) => real.aggregate(collection, query),
    delete: remove,
})

// Each probe uses \`ctx.admin.db\`: a test makes and reads rows that no client may write, and only the server of a
// test has these routes
// One run over one publication, where each delete fails with the code that its client id starts with
routes.post('/probe/failing', async (request, ctx) => {
    const { now, publication } = await request.json()
    const real = ctx.admin.db
    const tries = {}
    const db = withDelete(real, async (collection, id) => {
        const { client_id } = await real.get(collection, id)
        tries[client_id] = (tries[client_id] ?? 0) + 1
        throw Object.assign(new Error('the probe fails this delete'), { code: client_id.split('-')[0] })
    })
    const run = await prune(db, publication, null, now, () => false)
    return Response.json({ run, tries })
}, { public: true })

// One try of the look at the rows that stay, where the count of the rows fails
routes.post('/probe/uncounted', async (request, ctx) => {
    const { now, publication, isLastTry } = await request.json()
    const real = ctx.admin.db
    const db = {
        get: (collection, id) => real.get(collection, id),
        aggregate: async () => {
            throw new Error('the probe fails this read')
        },
        transaction: run => real.transaction(run),
    }
    try {
        await lookAtRows(db, { publication, at: now, days: 1 }, isLastTry)
    } catch (error) {
        return Response.json(error.message)
    }
    return Response.json(null)
}, { public: true })

// One run, in which an admin makes the days longer right after the first delete
routes.post('/probe/longer', async (request, ctx) => {
    const { now, publication, days } = await request.json()
    const real = ctx.admin.db
    const db = withDelete(real, async (collection, id) => {
        await real.delete(collection, id)
        await real.update('core/form_publications', publication, { retention_days: days })
    })
    return Response.json(await prune(db, publication, null, now, () => false))
}, { public: true })

routes.post('/probe/files', async request => {
    const { count } = await request.json()
    const stored = []
    for (let i = 0; i < count; i++) stored.push(await files.put('a', { name: i + '.txt' }))
    return Response.json(stored.map(({ id, size }) => ({ id, size })))
}, { public: true })

routes.post('/probe/submissions', async (request, ctx) => {
    const { form, publication, client, from, count, created, tableRows = 0, stored = [] } = await request.json()
    // A table of many short rows takes the most memory for its size: 4,900 rows are some 870 KB
    const t = Array.from({ length: tableRows }, (_, i) => ({ id: '' + i, a: 'a'.repeat(70), b: 'b'.repeat(70) }))
    const answers = tableRows ? { t } : { name: 'Ada' }
    // One large row in each transaction
    const size = tableRows || stored.length ? 1 : 20
    // In small parts: the \`beforeCommit\` hook of automation gets all rows of one transaction, and has 100 ms
    for (let start = from; start < from + count; start += size) {
        const write = () => ctx.admin.db.transaction(async tx => {
            for (let i = start; i < Math.min(start + size, from + count); i++) {
                const client_id = client + '-' + i
                const row = { form, publication, client_id, created, answers }
                const { id: submission } = await tx.create('core/form_submissions', row)
                for (const { id, size } of stored) {
                    const file = { submission, field: 'docs', file: id, size, name: 'a.txt' }
                    await tx.create('core/form_submission_files', file)
                }
            }
        })
        // A busy machine can pass the 100 ms. Nothing is saved then, so the seed of a test writes again. A client does not
        for (let attempt = 1; ; attempt++) {
            try {
                await write()
                break
            } catch (error) {
                if (error.code !== 'hook_timeout' || attempt === 5) throw error
            }
        }
    }
    return Response.json(true)
}, { public: true })

// A row with answers of \`bytes\` of JSON text, which no submit makes. It gives the refusal of the server, or null
routes.post('/probe/answers', async (request, ctx) => {
    const { form, publication, bytes } = await request.json()
    const answers = { t: 'x'.repeat(bytes - '{"t":""}'.length) }
    const row = { form, publication, client_id: 'sized-' + bytes, created: Date.now(), answers }
    try {
        await ctx.admin.db.create('core/form_submissions', row)
    } catch (error) {
        return Response.json({ code: error.code, field: error.field })
    }
    return Response.json(null)
}, { public: true })

routes.post('/probe/prune', async (request, ctx) => {
    const { now, publication, after = null, isLate = false } = await request.json()
    return Response.json(await prune(ctx.admin.db, publication, after, now, () => isLate))
}, { public: true })

// Tells the trigger of web forms about one run more than one time: two jobs at one time, and each of them two times,
// as a job that runs again does
jobs.define('probe-tell', async ({ payload }) => {
    const { entry, trigger } = findTrigger('core:form-submitted')
    const parts = entry.triggerParts.get(trigger.id)
    await parts.onRun(payload)
    await parts.onRun(payload)
})
routes.post('/probe/tell-twice', async request => {
    const outcome = await request.json()
    await Promise.all([jobs.enqueue('probe-tell', outcome), jobs.enqueue('probe-tell', outcome)])
    return Response.json(true)
}, { public: true })

const RULES = {
    submits: SUBMITS,
    uploads: UPLOADS,
    'network-uploads': NETWORK_UPLOADS,
    'network-tries': NETWORK_TRIES,
    tries: TRIES,
}
const BYTE_RULES = { bytes: UPLOAD_BYTES, 'network-bytes': NETWORK_UPLOAD_BYTES }

routes.post('/probe/fill', async (request, ctx) => {
    const { limit, publication, count } = await request.json()
    const { db } = ctx.admin
    const allow = rule => allowRequest({ db, kv }, rule, publication)
    // As the routes do: the bytes are a cost, and each submit and each upload is a request
    if (limit in BYTE_RULES) return Response.json({ passed: await allow({ ...BYTE_RULES[limit], cost: byteCost(count) }) })
    let passed = true
    // Many in one transaction: with a commit for each, a busy machine can pass the 10 s of the call
    for (let left = count; passed && left > 0; left -= 50) {
        await db.transaction(async () => {
            for (let i = 0; passed && i < Math.min(50, left); i++) passed = await allow(RULES[limit])
        })
    }
    return Response.json({ passed })
}, { public: true })

// The server knows each address of a test, so the probe asks as a request with none
routes.post('/probe/anonymous', async (request, ctx) => {
    const { publication } = await request.json()
    const free = []
    for (let i = 0; i < 13; i++) free.push(await takePlaces(null, publication))
    const places = free.filter(Boolean)
    for (const place of places) await place.free()
    const rule = { name: 'probe.network', limit: 1, windowMs: 60_000 }
    const unknown = { client: null, admin: ctx.admin }
    const allowed = [await allowNetwork(unknown, rule, publication), await allowNetwork(unknown, rule, publication)]
    return Response.json({ places: places.length, allowed })
}, { public: true })

// A part of a body that the route reads when the upload gave its places back already. The count of its places then
routes.post('/probe/keep-after-free', async request => {
    const { publication } = await request.json()
    const places = await takePlaces(null, publication)
    await places.free()
    // Until the test moves the clock to the time of a renewal
    const start = Date.now()
    while (Date.now() - start < UPLOAD_LEASE_RENEW_MS) await new Promise(done => setTimeout(done, 20))
    await places.keep()
    const found = await kv.list({ prefix: 'forms.uploading:' + publication + ':' })
    return Response.json(found.length)
}, { public: true })

// The places of an upload whose code ends before it can free them
routes.post('/probe/take-and-leave', async (request, ctx) => {
    const { publication } = await request.json()
    return Response.json((await takePlaces(ctx.client, publication)) !== null)
}, { public: true })

routes.post('/probe/places', async request => {
    const { publication } = await request.json()
    const found = await kv.list({ prefix: 'forms.uploading:' + publication + ':' })
    return Response.json(found.length)
}, { public: true })

routes.post('/probe/network-places', async () => {
    const found = await kv.list({ prefix: 'forms.uploading-from:' })
    return Response.json(found.length)
}, { public: true })

routes.post('/probe/hold', async (request, ctx) => {
    const { ms } = await request.json()
    await ctx.admin.db.transaction(async tx => {
        const end = Date.now() + ms
        while (Date.now() < end) await tx.find('core/form_publications', { limit: 1 })
    })
    return Response.json(true)
}, { public: true })

// A stamp of \`stamp.ts\` that is too young however slow the machine is: it says that the visitor got the form later
routes.post('/probe/young-stamp', async request => {
    const { publication } = await request.json()
    const data = { issued: Date.now() + 3_600_000 }
    const stamp = { purpose: 'forms.stamp', subject: publication, data, ttl: 7_200_000 }
    return Response.json(await tokens.sign(stamp))
}, { public: true })

routes.post('/probe/tickets', async request => {
    const { publication, client, field, count } = await request.json()
    const tickets = []
    for (let i = 0; i < count; i++) {
        const name = i + '.txt'
        const { id, size } = await files.put('a', { name })
        tickets.push(await makeTicket(publication, client, { file: id, field, size, name }))
    }
    return Response.json(tickets)
}, { public: true })
`

type Limit =
    | 'submits'
    | 'uploads'
    | 'bytes'
    | 'network-uploads'
    | 'network-bytes'
    | 'network-tries'
    | 'tries'

export interface FormsServer {
    server: TestServer
    /** The directory of the database, for `query`. */
    directory: string
    /** Counts `count` submits, uploads or bytes in one limit of a form. */
    fill: (limit: Limit, form: Form, count: number) => Promise<void>
    /** Like `fill`, but false when they are too many. The submits or uploads before the refused one then count. */
    fits: (limit: Limit, form: Form, count: number) => Promise<boolean>
    /** A stamp of the form that the server takes for one that is too young. */
    youngStamp: (form: Form) => Promise<string>
    /** Stores a submission with answers of `bytes`, and gives the refusal of the server, or null. */
    storeAnswers: (form: Form, bytes: number) => Promise<{ code: string; field: string } | null>
    /** Stores `count` files for a field, and gives their tickets. */
    tickets: (form: Form, client: string, field: string, count: number) => Promise<string[]>
    /** The uploads of the form that are open. */
    places: (form: Form) => Promise<number>
    /** The places that an upload of the form holds when a `keep` of it runs after its `free`. */
    keepAfterFree: (form: Form) => Promise<number>
    /** Takes the places of an upload of the form and never frees them, as an upload that the server cuts can do. */
    takeAndLeave: (form: Form) => Promise<unknown>
    /** The places of networks that all open uploads hold. An upload frees it after its place of the form. */
    networkPlaces: () => Promise<number>
    /** What a request with no known address gets: the upload places of 13 tries, and 2 tries of a limit of 1. */
    anonymous: (form: Form) => Promise<{ places: number; allowed: boolean[] }>
    /** Holds the one writer of the database for `ms`. The promise ends with the hold. */
    hold: (ms: number) => Promise<unknown>
    /** Makes `count` submissions of a form, with the client ids `<client>-0` and after. */
    submissions: (form: Form, rows: Submissions) => Promise<unknown>
    /**
     * Deletes the submissions of the form that are too old at `now`, with no time limit for a run. A row that a busy
     * machine could not delete gets four more runs, as the rounds of the job give it. It gives the last run.
     */
    prune: (form: Form, now: number) => Promise<Run>
    /** One run after the place `after`, whose time is over from its start. */
    lateRun: (form: Form, now: number, after: unknown) => Promise<Run>
    /** One run in which an admin sets `days` after the first delete. */
    longer: (form: Form, now: number, days: number) => Promise<Run>
    /** One run over the form at `now`, where each delete fails with the code that its client id starts with. */
    failing: (form: Form, now: number) => Promise<{ run: Run; tries: Record<string, number> }>
    /** One try of the look at the rows where their count fails, at `now`. It gives the error that the try ends with. */
    uncounted: (form: Form, now: number, isLastTry: boolean) => Promise<string | null>
    /** Makes the deletes of the rows with a `slow` client id slow, for `forMs` from the first of them. */
    slow: (forMs: number) => Promise<unknown>
    /** While `on`, the delete of a row with a `heavy` client id gets `hook_timeout`. */
    heavy: (on: boolean) => Promise<unknown>
    /** The lines of the log of the server that have each of these texts. */
    linesOf: (...texts: string[]) => string[]
    stop: () => Promise<void>
}

/** What one run of the delete of old submissions gives. */
export interface Run {
    /** Where the run stopped, or null at the end. */
    next: unknown
    /** The rows that a passing error left. */
    left: number
}

export interface Submissions {
    client: string
    count: number
    created: number
    /** The rows of a table in the answers of each one. */
    tableRows?: number
    /** The files of each one. */
    fileCount?: number
}

/**
 * A server of a copy of the app with the probe. `env` has settings of the server, and `packageFiles` the files of the
 * fictional package of the app.
 */
export async function startFormsServer(
    env: Record<string, string> = {},
    packageFiles: Record<string, string> = {}
): Promise<FormsServer> {
    const app = makeScratchApp(packageFiles)
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/forms-probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './forms-probe'\n")
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-forms-'))
    // `startWithJobs` makes a directory here, and the server makes its data directory in that one
    vi.stubEnv('TMPDIR', directory)
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    const { dir } = app
    const server = await startWithJobs(() =>
        startWithLog(directory, binary =>
            startServer({ app: dir, binary, env: 'test', trustProxy: true })
        )
    )
    vi.unstubAllEnvs()

    const probe = (route: string, body: unknown) =>
        withLog(server, async () => {
            const response = await server.fetch(`/api/core/probe/${route}`, {
                method: 'POST',
                body: JSON.stringify(body),
            })
            const answer = await response.text()
            if (!response.ok) throw new Error(`${route}: ${answer}`)
            return JSON.parse(answer)
        })

    async function fits(limit: Limit, { publication }: Form, count: number): Promise<boolean> {
        return (await probe('fill', { limit, publication, count })).passed
    }

    async function fill(limit: Limit, form: Form, count: number) {
        if (!(await fits(limit, form, count))) throw new Error(`fill ${limit}: ${count} is refused`)
    }

    const places = ({ publication }: Form): Promise<number> => probe('places', { publication })
    const networkPlaces = (): Promise<number> => probe('network-places', {})
    const takeAndLeave = ({ publication }: Form) => probe('take-and-leave', { publication })
    const anonymous = ({ publication }: Form) => probe('anonymous', { publication })
    const youngStamp = ({ publication }: Form): Promise<string> =>
        probe('young-stamp', { publication })
    const hold = (ms: number) => probe('hold', { ms })
    async function keepAfterFree({ publication }: Form): Promise<number> {
        let isDone = false
        const count: Promise<number> = probe('keep-after-free', { publication }).finally(() => {
            isDone = true
        })
        while (!isDone) {
            await server.clock.advance(UPLOAD_LEASE_RENEW_MS)
            await new Promise(resolve => setTimeout(resolve, 100))
        }
        return count
    }
    const storeAnswers = ({ id, publication }: Form, bytes: number) =>
        probe('answers', { form: id, publication, bytes })

    /** The files of one row. In parts: each file is a commit, and a busy machine makes 100 of them take 10 s. */
    async function storedFiles(count: number) {
        const stored: unknown[] = []
        while (stored.length < count)
            stored.push(...(await probe('files', { count: Math.min(20, count - stored.length) })))
        return stored
    }

    async function submissions(
        { id, publication }: Form,
        { count, fileCount = 0, ...made }: Submissions
    ) {
        // In parts: one call of a route has 10 s
        const most = made.tableRows || fileCount ? 1 : 200
        for (let from = 0; from < count; from += most) {
            const part = { form: id, publication, from, count: Math.min(most, count - from) }
            const stored = await storedFiles(fileCount)
            await probe('submissions', { ...part, ...made, stored })
        }
    }
    async function prune({ publication }: Form, now: number): Promise<Run> {
        let run: Run = await probe('prune', { publication, now })
        for (let round = 1; round <= 4 && run.left > 0; round++)
            run = await probe('prune', { publication, now })
        return run
    }
    const lateRun = ({ publication }: Form, now: number, after: unknown) =>
        probe('prune', { publication, now, after, isLate: true })
    const longer = ({ publication }: Form, now: number, days: number) =>
        probe('longer', { publication, now, days })
    const failing = ({ publication }: Form, now: number) => probe('failing', { publication, now })
    const uncounted = ({ publication }: Form, now: number, isLastTry: boolean) =>
        probe('uncounted', { publication, now, isLastTry })
    const slow = (forMs: number) => probe('set', { key: 'probe:slow', value: { forMs } })
    const heavy = (on: boolean) => probe('set', { key: 'probe:heavy', value: on })

    async function tickets({ publication }: Form, client: string, field: string, count: number) {
        const made: string[] = []
        // In parts: one call of a route has 10 s
        while (made.length < count) {
            const part = Math.min(10, count - made.length)
            made.push(...(await probe('tickets', { publication, client, field, count: part })))
        }
        return made
    }

    async function stop() {
        await server.stop()
        app.remove()
        rmSync(directory, { recursive: true, force: true })
    }

    return {
        server,
        directory,
        fill,
        fits,
        youngStamp,
        tickets,
        places,
        networkPlaces,
        takeAndLeave,
        anonymous,
        hold,
        keepAfterFree,
        storeAnswers,
        submissions,
        prune,
        lateRun,
        longer,
        failing,
        uncounted,
        slow,
        heavy,
        linesOf: (...texts: string[]) => linesOf(directory, ...texts),
        stop,
    }
}

const field = { page: 'main', width: 'full', required: false, hidden: false }

export const FIELDS: Row[] = [
    { ...field, key: 'name', label: 'Name', kind: 'text', required: true },
    { ...field, key: 'age', label: 'Age', kind: 'number' },
    { ...field, key: 'cv', label: 'CV', kind: 'file', accept: ['application/pdf', 'image/*'] },
    { ...field, key: 'photo', label: 'Photo', kind: 'file', accept: [] },
    { ...field, key: 'docs', label: 'Docs', kind: 'file', accept: [], multiple: true },
]

export interface Form {
    id: string
    publication: string
    path: string
}

/** A published web form. `set` is what the test changes of its publication. */
export async function publishForm(
    admin: SignedInClient,
    set: Row = {},
    fields: Row[] = FIELDS,
    rules: Row[] = []
): Promise<Form> {
    const id = newId()
    await insert(admin, 'core/forms', {
        id,
        host: 'core:web_form',
        name: 'Order',
        slug: `order_${id.toLowerCase()}`,
        definition: { version: 1, pages: [{ key: 'main', title: 'Order' }], fields, rules },
        is_default: false,
        archived: false,
        position: 1,
    })
    const publication = newId()
    await insert(admin, 'core/form_publications', {
        id: publication,
        form: id,
        enabled: true,
        ...set,
    })
    // The server makes the token of a write of a user
    const made = (await rows(admin, 'core/form_publications')).find(row => row.id === publication)
    return { id, publication, path: `/api/core/forms/public/${made?.token}` }
}

/** A stamp that is old enough: the clock of the server moves past the least time of a person. */
export async function oldStamp(server: TestServer, form: Form): Promise<string> {
    const shown = await server.fetch(form.path)
    const { stamp } = await shown.json()
    await server.clock.advance(3_000)
    return stamp
}

export interface Upload {
    body: BodyInit
    name?: string
    type?: string
    stamp: string
    client: string
    headers?: Record<string, string>
}

let visitors = 0

/**
 * The server trusts the test as a proxy. Each request then comes from a network of its own, so that the limits of one
 * network count only where a test gives the address.
 */
const newVisitor = () => {
    visitors += 1
    return { 'X-Forwarded-For': `10.0.${Math.floor(visitors / 250)}.${(visitors % 250) + 1}` }
}

export const uploadHeaders = (server: TestServer, upload: Omit<Upload, 'body'>) => ({
    ...newVisitor(),
    Origin: server.url,
    'Content-Type': upload.type ?? 'application/octet-stream',
    'X-File-Name': encodeURIComponent(upload.name ?? 'a.pdf'),
    'X-Form-Client': upload.client,
    'X-Form-Stamp': upload.stamp,
    ...upload.headers,
})

export const uploadFile = (server: TestServer, form: Form, key: string, upload: Upload) =>
    server.fetch(`${form.path}/files/${key}`, {
        method: 'POST',
        headers: uploadHeaders(server, upload),
        body: upload.body,
    })

export interface Answer {
    status: number
    headers: IncomingHttpHeaders
    /** Each route has its own shape. */
    body: { error?: { code: string; message: string }; [key: string]: unknown }
}

/**
 * An upload that the test writes part by part, with no `Content-Length` unless `headers` of the upload gives one.
 * `drop` is a client that goes away, and `answer` then never settles.
 */
export function openUpload(
    server: TestServer,
    form: Form,
    key: string,
    upload: Omit<Upload, 'body'>
) {
    const url = `${server.url}${form.path}/files/${key}`
    const call = httpRequest(url, { method: 'POST', headers: uploadHeaders(server, upload) })
    const answer = new Promise<Answer>((resolve, reject) => {
        call.on('response', response => {
            let text = ''
            response.setEncoding('utf8')
            response.on('data', part => {
                text += part
            })
            response.on('end', () => {
                const { statusCode = 0, headers } = response
                resolve({ status: statusCode, headers, body: JSON.parse(text) })
                call.destroy()
            })
        })
        call.on('error', error => {
            if (!call.destroyed) reject(error)
        })
    })
    call.flushHeaders()
    return { call, answer, drop: () => call.destroy() }
}

/**
 * An upload with no `Content-Length`. With `isWhole` false the body has no end, so an answer says that the server did
 * not wait for the rest. A test sends no byte that the server does not read: a server that closes the connection while
 * a client writes can take its answer with it.
 */
export function uploadStream(
    server: TestServer,
    form: Form,
    key: string,
    upload: Omit<Upload, 'body'>,
    bytes: Uint8Array,
    { isWhole }: { isWhole: boolean }
): Promise<Answer> {
    const { call, answer } = openUpload(server, form, key, upload)
    call.write(bytes)
    if (isWhole) call.end()
    return answer
}

export const submitForm = (
    server: TestServer,
    form: Form,
    body: unknown,
    headers: Record<string, string> = {}
) =>
    server.fetch(`${form.path}/submit`, {
        method: 'POST',
        headers: {
            ...newVisitor(),
            Origin: server.url,
            'Content-Type': 'application/json',
            ...headers,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    })

/** Reads the database of the server of `startFormsServer`, from its `directory`: no route lists files. */
export function query(directory: string, sql: string, ...values: string[]) {
    const [path] = globSync(join(directory, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        return database.prepare(sql).all(...values)
    } finally {
        database.close()
    }
}
