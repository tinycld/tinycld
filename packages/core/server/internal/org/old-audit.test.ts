// How long the audit log keeps its entries: the setting, who changes it, and the daily job that deletes older entries.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect, type JsonValue, newId, type Row } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { startServer } from '@ferrobase/client/testing'
import { ROUND_WAITS } from '@tinycld/core/server/internal/delete-parts'
import { deleteOldEntries } from '@tinycld/core/server/internal/org/old-audit'
import {
    type Client,
    insert,
    rows,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLoggedLimitOfTime,
    settleJobs,
    startWithJobs,
    syncUrl,
    type TestServer,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

// No client writes an entry
const PROBE = `
import { jobs, rpc } from 'ferrobase:server'

jobs.define('probe-rows', async ({ payload: { rows }, db }) => {
    for (let start = 0; start < rows.length; start += 500) {
        const batch = rows.slice(start, start + 500)
        await db.batch(batch.map(record => ({ create: 'core/audit_logs', record })))
    }
})

rpc.define('core.probeAudit', async ({ op, rows, where }, ctx) => {
    if (op === 'job') return jobs.enqueue('probe-rows', { rows })
    return ctx.admin.db.find('core/audit_logs', { where, limit: 1000 })
})
`

const HOUR = 3_600_000
const DAY = 24 * HOUR
const MINUTE = 60_000

const ONLY_AN_OWNER = {
    code: 'rejected',
    reason: 'owner_only',
    message: 'Only an owner can change how long the audit log keeps its entries.',
}
const BAD_VALUE = {
    code: 'rejected',
    reason: 'bad_audit_time',
    message: 'Choose 90 days, 1 year, 3 years or never.',
}
const KEEPS_ITS_NAME = {
    code: 'rejected',
    reason: 'bad_audit_time',
    message: 'The setting of the audit log keeps its name.',
}

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const timeRow = (value: JsonValue) => ({ id: newId(), app: 'core', name: 'audit_log_days', value })

const storedRow = async (reader: Client) =>
    (await rows(reader, 'core/settings')).find(row => row.name === 'audit_log_days')

/** Before the tests of the job: these move the clock past the end of a session. */
describe('who changes how long the log keeps an entry', () => {
    /** A member who also manages the server, which makes nobody an owner. */
    async function serverManager() {
        const root = await server.signInAs('admin@tinycld.org')
        const person = await clients.signIn('admin')
        const answer = await root.fetch(`/api/auth/admin/users/${person.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ superuser: true }),
        })
        expect(answer.status, await answer.clone().text()).toBe(200)
        return clients.signInAgain(person)
    }

    /**
     * A person who manages the server, with the role admin, who works as the owner. The server of this file is its own, so
     * the account of the seed can get that right and that role.
     */
    async function actingAsOwner() {
        const root = await server.signInAs('admin@tinycld.org')
        const owner = await server.signInAs('user@tinycld.org')
        const auth = createAuth({
            url: server.url,
            storage: memoryStorage(),
            plainStorage: memoryStorage(),
        })
        await auth.signIn('collaborator@tinycld.org', 'TestUser1234!')
        const me = await (await auth.fetch('/api/auth/me')).json()
        const answer = await root.fetch(`/api/auth/admin/users/${me.user.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ role: 'admin', superuser: true }),
        })
        expect(answer.status, await answer.clone().text()).toBe(200)
        // The change of the role ended the session
        await auth.signIn('collaborator@tinycld.org', 'TestUser1234!')
        await auth.reauth({ password: 'TestUser1234!' })
        await auth.impersonate(owner.id)
        const connection = connect({ url: syncUrl(server), auth })
        onTestFinished(() => connection.close())
        return { id: owner.id, connection }
    }

    test('a person who manages the server does not make the row as an owner', async () => {
        const acting = await actingAsOwner()
        await expect(insert(acting, 'core/settings', timeRow(365))).rejects.toMatchObject(
            ONLY_AN_OWNER
        )
        expect(await storedRow(await clients.signIn('owner'))).toBeUndefined()
    })

    test('an admin and a person who manages the server do not make the row', async () => {
        for (const client of [await clients.signIn('admin'), await serverManager()]) {
            await expect(insert(client, 'core/settings', timeRow(365))).rejects.toMatchObject(
                ONLY_AN_OWNER
            )
        }
        expect(await storedRow(await clients.signIn('owner'))).toBeUndefined()
    })

    test('an owner makes the row and changes it, with the choices only', async () => {
        const owner = await clients.signIn('owner')
        for (const value of [30, '90', 'always', null]) {
            await expect(insert(owner, 'core/settings', timeRow(value))).rejects.toMatchObject(
                BAD_VALUE
            )
        }
        const row = await insert(owner, 'core/settings', timeRow(365))
        for (const value of [1095, 'never', 90]) {
            await update(owner, 'core/settings', row.id, { value })
            expect(await storedRow(owner)).toMatchObject({ value })
        }
        await expect(update(owner, 'core/settings', row.id, { value: 7 })).rejects.toMatchObject(
            BAD_VALUE
        )
    })

    test('an admin and a person who manages the server do not change the row', async () => {
        const owner = await clients.signIn('owner')
        const before = await storedRow(owner)
        const id = String(before?.id)
        for (const client of [await clients.signIn('admin'), await serverManager()]) {
            const changes: Row[] = [{ value: 'never' }, { app: 'widgets' }, { name: 'theme' }]
            for (const change of changes) {
                await expect(update(client, 'core/settings', id, change)).rejects.toMatchObject(
                    ONLY_AN_OWNER
                )
            }
        }
        expect(await storedRow(owner)).toEqual(before)
    })

    test('a person who manages the server does not change the row as an owner', async () => {
        const owner = await clients.signIn('owner')
        const before = await storedRow(owner)
        const acting = await actingAsOwner()
        await expect(
            update(acting, 'core/settings', String(before?.id), { value: 'never' })
        ).rejects.toMatchObject(ONLY_AN_OWNER)
        expect(await storedRow(owner)).toEqual(before)
    })

    test('the row keeps its name, and no other row takes it', async () => {
        const owner = await clients.signIn('owner')
        const id = String((await storedRow(owner))?.id)
        const renames: Row[] = [{ app: 'widgets' }, { name: 'theme' }]
        for (const change of renames) {
            await expect(update(owner, 'core/settings', id, change)).rejects.toMatchObject(
                KEEPS_ITS_NAME
            )
        }
        // An admin changes other settings, but cannot turn one into this one
        const admin = await clients.signIn('admin')
        const other = await insert(admin, 'core/settings', {
            id: newId(),
            app: 'widgets',
            name: 'audit_log_days',
            value: 'never',
        })
        await expect(
            update(admin, 'core/settings', other.id, { app: 'core' })
        ).rejects.toMatchObject(ONLY_AN_OWNER)
    })
})

/** A new sign-in for each call: a move of the clock by days ends the session. */
async function probe(args: Row) {
    const boss = await clients.signIn('owner')
    return boss.connection.call('core.probeAudit', args) as Promise<unknown>
}

const entry = (resource_id: string, created: number) => ({
    id: newId(),
    verb: 'created',
    resource_type: 'widgets/parts',
    resource_id,
    created,
})

async function addEntries(records: Row[]) {
    await probe({ op: 'job', rows: records })
    await settleJobs(server)
}

/** By the prefix that each test has alone. */
async function left(prefix: string) {
    const where = { resource_type: { _eq: 'widgets/parts' } }
    const found = (await probe({ op: 'find', where })) as Row[]
    return found
        .map(row => String(row.resource_id))
        .filter(id => id.startsWith(prefix))
        .sort()
}

/** As an owner, or past the server for a value that no hook lets through. */
async function keepFor(value: JsonValue) {
    const owner = await clients.signIn('owner')
    const row = await storedRow(owner)
    if (row === undefined) await insert(owner, 'core/settings', timeRow(value))
    else await update(owner, 'core/settings', String(row.id), { value })
}

const storePastServer = (value: string) =>
    withDatabase(server, database =>
        database
            .prepare('UPDATE core_settings SET value = ? WHERE name = ?')
            .run(value, 'audit_log_days')
    )

const removeRow = () =>
    withDatabase(server, database =>
        database.prepare('DELETE FROM core_settings WHERE name = ?').run('audit_log_days')
    )

const lines = (text: string) => linesOf(logs, 'audit.old_entries', text)

async function pass(time: number) {
    await server.clock.advance(time)
    await settleJobs(server)
}

/** The next time of the daily job, after the time now. */
async function nextRun() {
    const now = await server.clock.advance(0)
    const today = now - (now % DAY) + 3 * HOUR + 27 * MINUTE
    // Room to add the rows before the job comes
    return today > now + HOUR ? today : today + DAY
}

/** Moves the clock past `run`, and past each next round that the job can have after an error of a busy machine. */
async function runJob(run: number) {
    const known = lines('could not be deleted').length
    await pass(run - (await server.clock.advance(0)))
    for (const wait of ROUND_WAITS) await pass(wait)
    const failures = lines('could not be deleted').slice(known)
    expect(failures.filter(line => !isLoggedLimitOfTime(line))).toEqual([])
}

/** An entry that is one minute older than the time at the next run, and one that is one minute younger. */
async function atTheLimit(prefix: string, days: number) {
    const run = await nextRun()
    await addEntries([
        entry(`${prefix}-old`, run - days * DAY - MINUTE),
        entry(`${prefix}-young`, run - days * DAY + MINUTE),
    ])
    await runJob(run)
}

describe('the daily job for old entries of the audit log', () => {
    test('with no row keeps an entry for 90 days', async () => {
        removeRow()
        await atTheLimit('none', 90)
        expect(await left('none')).toEqual(['none-young'])
    })

    test.each([90, 365, 1095])('keeps an entry for the %i days of the row', async days => {
        await keepFor(days)
        await atTheLimit(`days${days}`, days)
        expect(await left(`days${days}-`)).toEqual([`days${days}-young`])
    })

    test('deletes nothing with "never"', async () => {
        await keepFor('never')
        const run = await nextRun()
        await addEntries([entry('never-old', run - 4000 * DAY)])
        await runJob(run)
        expect(await left('never')).toEqual(['never-old'])
    })

    test.each([
        '30',
        '"90"',
        'null',
    ])('deletes nothing with the stored value %s, and says it once', async value => {
        await keepFor(90)
        storePastServer(value)
        const prefix = `wrong${value.replaceAll('"', 'q')}`
        const run = await nextRun()
        await addEntries([entry(`${prefix}-old`, run - 4000 * DAY)])
        const known = lines('not valid').length
        await runJob(run)
        expect(await left(prefix)).toEqual([`${prefix}-old`])
        expect(lines('not valid')).toHaveLength(known + 1)
        // Else the next test deletes it
        storePastServer('90')
    })

    test('deletes more rows than one part', async () => {
        await keepFor(90)
        const run = await nextRun()
        const at = run - 100 * DAY
        await addEntries(
            Array.from({ length: 450 }, (_, index) => entry(`many-${index}`, at + index))
        )
        await runJob(run)
        expect(await left('many')).toEqual([])
    })

    test('keeps the new entry of a change of the time', async () => {
        const run = await nextRun()
        await pass(run - HOUR - (await server.clock.advance(0)))
        await keepFor(365)
        await keepFor(90)
        const owner = await clients.signIn('owner')
        const id = String((await storedRow(owner))?.id)
        const entries = async () =>
            ((await probe({ op: 'find', where: { resource_id: { _eq: id } } })) as Row[]).filter(
                row => Number(row.created) > run - DAY
            )
        const before = await entries()
        expect(before.length).toBeGreaterThan(0)
        await runJob(run)
        expect(await entries()).toEqual(before)
    })
})

describe('the exact limit of the time', () => {
    test('is the time now less the days of the row: an entry of that very time stays', async () => {
        const now = 1_900_000_000_000
        vi.spyOn(Date, 'now').mockReturnValue(now)
        const asked: unknown[] = []
        const db = {
            find: async () => [],
            aggregate: async (_collection: string, { where }: { where: unknown }) => {
                asked.push(where)
                return [{ group: [], values: { count: 0 } }]
            },
        }
        const server = { jobs: { enqueue: vi.fn() }, log: { error: vi.fn() } }
        await deleteOldEntries({}, ...([db, server] as unknown as [never, never]))
        expect(asked).toEqual([{ created: { _gt: 0, _lt: now - 90 * DAY } }])
        vi.restoreAllMocks()
    })
})
