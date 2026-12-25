// The size of `users.metadata`. Only server code writes it, and each read of whole rows of `users` has it.
import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// A feature package. Each write has full authority: no rule permits a write of the metadata.
const SERVER = `
import { jobs, kv, routes, rpc } from 'ferrobase:server'

rpc.define('widgets.setUser', async ({ id, set }, { admin }) => {
    await admin.db.update('users', id, set)
})
rpc.define('widgets.makeUser', async (record, { admin }) => {
    await admin.db.create('users', record)
})
jobs.define('set-user', async ({ payload: { key, id, set }, db }) => {
    const answer = await db.update('users', id, set).then(() => 'saved', error => error.reason ?? error.code)
    await kv.set(key, answer)
}, { attempts: 1 })
rpc.define('widgets.setUserInJob', payload => jobs.enqueue('set-user', payload))
rpc.define('widgets.jobAnswer', key => kv.get(key))
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
/** The server makes its data directory there. */
let directory: string

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    directory = mkdtempSync(join(tmpdir(), 'tinycld-metadata-'))
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startWithJobs(() =>
            startServer({ app: app.dir, binary: app.binary, env: 'test' })
        )
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

/** A value whose JSON has this number of bytes: `{"text":""}` has 11. */
const ofBytes = (bytes: number) => ({ text: 'x'.repeat(bytes - 11) })
const LARGEST = ofBytes(16 * 1024)
const TOO_LARGE = ofBytes(16 * 1024 + 1)

const refused = {
    code: 'rejected',
    reason: 'metadata_too_large',
    field: 'metadata',
    message: expect.stringContaining('16384 bytes'),
}

const tooMany = { ...refused, message: expect.stringContaining('500 values') }

const setUser = (id: string, set: object) =>
    owner.connection.call('widgets.setUser', { id, set: JSON.parse(JSON.stringify(set)) })

const userRow = async (id: string) => (await rows(owner, 'users')).find(row => row.id === id)
const metadataOf = async (id: string) => (await userRow(id))?.metadata

/** The database itself: no hook runs, as in a version of the server with no bound. */
function store(id: string, metadata: object) {
    const [path = ''] = globSync('*/*/db/data.sqlite', { cwd: directory })
    const database = new DatabaseSync(join(directory, path))
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        const { changes } = database
            .prepare('UPDATE users SET metadata = ? WHERE id = ?')
            .run(JSON.stringify(metadata), id)
        expect(changes).toBe(1)
    } finally {
        database.close()
    }
}

test('a function with full authority stores 16 KiB at most', async () => {
    const { id } = await clients.signIn('member')
    await setUser(id, { metadata: LARGEST })
    expect(await metadataOf(id)).toEqual(LARGEST)
    await expect(setUser(id, { metadata: TOO_LARGE })).rejects.toMatchObject(refused)
    expect(await metadataOf(id)).toEqual(LARGEST)
})

test('the limit counts bytes, and not characters', async () => {
    const { id } = await clients.signIn('member')
    // Three bytes each
    await expect(setUser(id, { metadata: { text: '€'.repeat(6_000) } })).rejects.toMatchObject(
        refused
    )
    await setUser(id, { metadata: { text: '€'.repeat(5_000) } })
})

test.each([
    ['in one list', (count: number) => Array.from({ length: count - 1 }, () => ({}))],
    [
        'at each depth',
        (count: number) => ({
            // The object, the list, and in each part of it four values
            list: Array.from({ length: Math.floor((count - 2) / 4) }, () => ({ a: [1, null] })),
            ...Object.fromEntries(
                Array.from({ length: (count - 2) % 4 }, (_, index) => [`rest${index}`, false])
            ),
        }),
    ],
])('500 values are permitted, and 501 are not: %s', async (_, ofValues) => {
    const { id } = await clients.signIn('member')
    await setUser(id, { metadata: ofValues(500) })
    expect(await metadataOf(id)).toEqual(ofValues(500))
    await expect(setUser(id, { metadata: ofValues(501) })).rejects.toMatchObject(tooMany)
    expect(await metadataOf(id)).toEqual(ofValues(500))
})

test('many values that are stored already stay until they change', async () => {
    const { id } = await clients.signIn('member')
    const stored = Array.from({ length: 600 }, () => ({}))
    store(id, stored)
    await setUser(id, { metadata: stored, avatar_color: 'teal' })
    expect(await userRow(id)).toMatchObject({ metadata: stored, avatar_color: 'teal' })
    await expect(setUser(id, { metadata: stored.slice(1) })).rejects.toMatchObject(tooMany)
})

test('a new user has the same limits', async () => {
    const make = (values: object) => {
        const record = { id: newId(), name: 'New User', role: 'member', ...values }
        return owner.connection.call('widgets.makeUser', record).then(() => record.id)
    }
    expect(await metadataOf(await make({ metadata: LARGEST }))).toEqual(LARGEST)
    await expect(make({ metadata: TOO_LARGE })).rejects.toMatchObject(refused)
    const many = Array.from({ length: 500 }, () => 1)
    await expect(make({ metadata: many })).rejects.toMatchObject(tooMany)
    expect(await userRow(await make({ avatar_color: 'teal' }))).toMatchObject({
        avatar_color: 'teal',
    })
    await expect(make({ avatar_color: 'x'.repeat(21) })).rejects.toMatchObject({
        code: 'rejected',
        reason: 'avatar_color_invalid',
        field: 'avatar_color',
    })
})

test('a job has the same limit', async () => {
    const { id } = await clients.signIn('member')
    const inJob = async (metadata: object) => {
        const key = newId()
        const payload = { key, id, set: { metadata } }
        await owner.connection.call('widgets.setUserInJob', payload)
        await settleJobs(server)
        return owner.connection.call('widgets.jobAnswer', key)
    }
    expect(await inJob(LARGEST)).toBe('saved')
    expect(await inJob(TOO_LARGE)).toBe('metadata_too_large')
    expect(await metadataOf(id)).toEqual(LARGEST)
})

test('a large value that is stored already stays until it changes, and a null clears it', async () => {
    const { id } = await clients.signIn('member')
    const stored = { ...ofBytes(40_000), isTester: true }
    store(id, stored)
    await setUser(id, { avatar_color: 'teal' })
    // The same content in another order
    await setUser(id, { metadata: { isTester: true, text: stored.text }, avatar_emoji: '🦖' })
    expect(await userRow(id)).toMatchObject({ avatar_color: 'teal', avatar_emoji: '🦖' })
    const smaller = { ...stored, text: stored.text.slice(1) }
    await expect(setUser(id, { metadata: smaller })).rejects.toMatchObject(refused)
    await setUser(id, { metadata: null })
    expect(await metadataOf(id)).toBeNull()
})

test('the delete of a user clears a large value that is stored already', async () => {
    const leaver = await clients.signIn('member')
    store(leaver.id, ofBytes(40_000))
    expect(await metadataOf(leaver.id)).toEqual(ofBytes(40_000))
    leaver.connection.close()
    const answer = await owner.fetch(`/api/auth/admin/users/${leaver.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ options: {} }),
    })
    expect(answer.status, await answer.text()).toBe(200)
    expect(await userRow(leaver.id)).toMatchObject({ deleted: true, metadata: null })
})
