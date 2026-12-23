// For the server tests of web forms: a published form, what its page sends, and what the server holds.
import { appendFileSync, globSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { insert, rows, type SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { vi } from 'vitest'

// A hook that refuses the row of one file, so that a test can make the transaction of a submit fail. A route that
// counts many requests of a limit in one, so that a test of its edge needs only two real requests. And a route that
// stores many files with their tickets in one, for a test that needs them for a submit.
const PROBE = `
import { files, hooks, kv, reject, routes } from 'ferrobase:server'
import { SUBMITS, UPLOAD_BYTES, UPLOADS } from './internal/forms/web/limits'
import { makeTicket } from './internal/forms/web/ticket'
import { allowRequest } from './rate-limit'

hooks.before('core/form_submission_files', 'create', ({ record }) => {
    if (record.name === 'fail.pdf') throw reject('probe_failure', 'The probe refuses this file.')
})

const RULES = { submits: SUBMITS, uploads: UPLOADS, bytes: UPLOAD_BYTES }

routes.post('/probe/fill', async (request, ctx) => {
    const { limit, publication, cost } = await request.json()
    const rule = { ...RULES[limit], cost }
    return Response.json({ passed: await allowRequest({ db: ctx.admin.db, kv }, rule, publication) })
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

export interface FormsServer {
    server: TestServer
    /** The directory of the database, for `query`. */
    directory: string
    /** Counts `cost` requests of one limit of a form. */
    fill: (limit: 'submits' | 'uploads' | 'bytes', form: Form, cost: number) => Promise<void>
    /** Stores `count` files for a field, and gives their tickets. */
    tickets: (form: Form, client: string, field: string, count: number) => Promise<string[]>
    stop: () => Promise<void>
}

/** A server of a copy of the app with the probe. */
export async function startFormsServer(): Promise<FormsServer> {
    const app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/forms-probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './forms-probe'\n")
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-forms-'))
    // The server makes its data directory here
    vi.stubEnv('TMPDIR', directory)
    const server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    vi.unstubAllEnvs()

    async function fill(limit: string, { publication }: Form, cost: number) {
        const response = await server.fetch('/api/core/probe/fill', {
            method: 'POST',
            body: JSON.stringify({ limit, publication, cost }),
        })
        const answer = await response.text()
        if (answer !== '{"passed":true}') throw new Error(`fill ${limit}: ${answer}`)
    }

    async function tickets({ publication }: Form, client: string, field: string, count: number) {
        const response = await server.fetch('/api/core/probe/tickets', {
            method: 'POST',
            body: JSON.stringify({ publication, client, field, count }),
        })
        return response.json()
    }

    async function stop() {
        await server.stop()
        app.remove()
        rmSync(directory, { recursive: true, force: true })
    }

    return { server, directory, fill, tickets, stop }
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
    fields: Row[] = FIELDS
): Promise<Form> {
    const id = newId()
    await insert(admin, 'core/forms', {
        id,
        host: 'core:web_form',
        name: 'Order',
        slug: `order_${id.toLowerCase()}`,
        definition: { version: 1, pages: [{ key: 'main', title: 'Order' }], fields },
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

export const uploadHeaders = (server: TestServer, upload: Omit<Upload, 'body'>) => ({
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
): Promise<{ status: number; body: unknown }> {
    return new Promise((resolve, reject) => {
        const url = `${server.url}${form.path}/files/${key}`
        const headers = uploadHeaders(server, upload)
        const call = httpRequest(url, { method: 'POST', headers }, response => {
            let text = ''
            response.setEncoding('utf8')
            response.on('data', part => {
                text += part
            })
            response.on('end', () => {
                call.destroy()
                resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) })
            })
        })
        call.on('error', reject)
        call.write(bytes)
        if (isWhole) call.end()
    })
}

export const submitForm = (
    server: TestServer,
    form: Form,
    body: unknown,
    headers: Record<string, string> = {}
) =>
    server.fetch(`${form.path}/submit`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    })

/** Reads the database of a server whose data directory is in `directory`: no route lists files. */
export function query(directory: string, sql: string, ...values: string[]) {
    const [path] = globSync(join(directory, '*/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        return database.prepare(sql).all(...values)
    } finally {
        database.close()
    }
}
