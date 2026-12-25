import { appendFileSync, globSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { FIT_TEXT_CASES } from '@tinycld/core/server/internal/notify/fit-text-cases'
import type { Reader } from '@tinycld/core/server/internal/notify/kinds'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { failedHooksOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// These modules in the engine of the server, in routes of core. The engine has its own regular expressions, and only the
// database of a server has the limits of a read.

/** The most ids that `activeUsers` reads at one time in this test. */
const PART_SIZE = 2
/** More than one part. */
const GUESTS = 4
/** More than one answer of an aggregate can have. */
const CROWD = 1001

const PROBE = `
import { routes } from 'ferrobase:server'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { FIT_TEXT_CASES } from '@tinycld/core/server/internal/notify/fit-text-cases'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import { safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

routes.get('/probe-texts', () => Response.json(
    FIT_TEXT_CASES.map(([, text, limits]) => fitText(text, limits))
), { public: true })
routes.post('/probe-paths', async request => Response.json(
    (await request.json()).map(safePath)
), { public: true })
routes.post('/probe-users', async (request, ctx) => Response.json(
    await activeUsers(ctx.admin.db, await request.json(), ${PART_SIZE})
), { public: true })
routes.post('/probe-crowd', async (_request, ctx) => Response.json(
    await activeUsers(ctx.admin.db, { roles: ['guest'] })
), { public: true })
routes.post('/probe-decisions', async (request, ctx) => {
    const question = { type: 'automation', userIds: await request.json(), record: null }
    const answer = decideFor(ctx.admin.db, 'core', question)
    return Response.json(await answer.then(({ size }) => size, ({ message }) => message))
}, { public: true })
`

let app: ScratchApp
let server: TestServer
let owner: SignedIn
let admin: SignedIn
let member: SignedIn
let disabled: SignedIn
let deleted: SignedIn

const changeUser = ({ id }: SignedIn, method: string, body?: object) =>
    withLog(server, async () => {
        const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })
        expect(answer.ok, await answer.text()).toBe(true)
    })

/** Past the server: 500 sign-ins take more than 30 s on a busy machine. Only the rows are there, not the accounts. */
function copyGuest(count: number) {
    const [path = ''] = globSync(join(dirname(app.dir), 'logs/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    // A trigger of `users` asks the server with it if its sign-in system writes the row
    database.function('ferrobase_auth_scope', () => 1)
    try {
        database.exec(`
            PRAGMA busy_timeout = 5000;
            CREATE TEMP TABLE one AS SELECT * FROM users WHERE role = 'guest' LIMIT 1;
            BEGIN IMMEDIATE;
        `)
        const copy = database.prepare('INSERT INTO users SELECT * FROM one')
        for (let made = 0; made < count; made += 1) {
            database.prepare('UPDATE one SET id = ?').run(newId())
            copy.run()
        }
        database.exec('COMMIT')
    } finally {
        database.close()
    }
}

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const core = join(app.dir, 'packages/core')
    // The seed of core makes users of its own
    rmSync(join(core, 'seed.ts'))
    writeFileSync(join(core, 'server/internal/notify/probe.ts'), PROBE)
    appendFileSync(join(core, 'server/index.ts'), "import './internal/notify/probe'\n")
    // Beside the app, so `app.remove()` removes the log too
    const logs = join(dirname(app.dir), 'logs')
    mkdirSync(logs)
    const { dir } = app
    // The server makes its data directory there
    vi.stubEnv('TMPDIR', logs)
    server = await startWithLog(logs, binary => startServer({ app: dir, binary, env: 'test' }))
    vi.unstubAllEnvs()
    owner = await server.signIn({ role: 'owner' })
    admin = await server.signIn({ role: 'admin' })
    member = await server.signIn({ role: 'member' })
    disabled = await server.signIn({ role: 'admin' })
    deleted = await server.signIn({ role: 'admin' })
    await changeUser(disabled, 'PATCH', { disabled: true })
    await changeUser(deleted, 'DELETE')
    // Not in a seed: a seeded user has a password, and its hash takes time
    await Promise.all(Array.from({ length: GUESTS }, () => server.signIn({ role: 'guest' })))
    await server.hooks.settled()
    // `settled` also counts a hook that failed
    expect(failedHooksOf(logs)).toEqual([])
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

const post = <Result>(path: string, body: unknown): Promise<Result> =>
    withLog(server, async () => {
        const answer = await server.fetch(`/api/core/${path}`, {
            method: 'POST',
            body: JSON.stringify(body),
        })
        const text = await answer.text()
        expect(answer.ok, text).toBe(true)
        return JSON.parse(text)
    })

const activeUsers = (where: { roles?: string[]; ids?: string[] }) =>
    post<Reader[]>('probe-users', where)
const idsOf = (users: readonly { id: string }[]) => users.map(({ id }) => id).sort()

test('fits each text as in the unit test', async () => {
    const answer = await server.fetch('/api/core/probe-texts')
    expect(await answer.json()).toEqual(FIT_TEXT_CASES.map(([, , , expected]) => expected))
})

test('checks a path as in the unit test', async () => {
    const paths = ['/a/widgets/1?thread=2', '/a/%2e%2e/api', '/a/x\u0085', '/a\\x', '/abc']
    expect(await post('probe-paths', paths)).toEqual([paths[0], null, null, null, null])
})

test('decides for at most 100 users at one time', async () => {
    const ids = Array.from({ length: 101 }, () => newId())
    expect(await post('probe-decisions', ids.slice(1))).toBe(100)
    expect(await post('probe-decisions', ids)).toContain('at most 100')
})

describe('activeUsers', () => {
    test('gives the users of the roles, without a deleted and a disabled one', async () => {
        const managers = await activeUsers({ roles: ['owner', 'admin'] })
        expect(idsOf(managers)).toEqual(idsOf([owner, admin]))
        expect(managers).toContainEqual({ id: admin.id, role: 'admin', disabled: false })
    })

    test('gives the users of the ids, each one time', async () => {
        const ids = [member.id, disabled.id, deleted.id, admin.id, member.id, newId()]
        expect(idsOf(await activeUsers({ ids }))).toEqual(idsOf([admin, member]))
    })

    test('takes both limits together', async () => {
        const ids = [member.id, admin.id]
        expect(idsOf(await activeUsers({ ids, roles: ['admin'] }))).toEqual([admin.id])
    })

    test('an empty list is nobody', async () => {
        expect(await activeUsers({ ids: [] })).toEqual([])
        expect(await activeUsers({ roles: [] })).toEqual([])
        expect(await activeUsers({ ids: [], roles: ['owner'] })).toEqual([])
        expect(await activeUsers({ ids: [owner.id], roles: [] })).toEqual([])
    })

    test('reads more than one part, by role and by id', async () => {
        const guests = idsOf(await activeUsers({ roles: ['guest'] }))
        expect(new Set(guests).size).toBe(GUESTS)
        expect(guests).toHaveLength(GUESTS)
        expect(idsOf(await activeUsers({ ids: guests }))).toEqual(guests)
        const all = await activeUsers({})
        expect(idsOf(all)).toEqual(idsOf([...guests.map(id => ({ id })), owner, admin, member]))
        const roleOf = new Map(all.map(({ id, role }) => [id, role]))
        for (const id of guests) expect(roleOf.get(id)).toBe('guest')
        const others = [owner, admin, member].map(({ id }) => roleOf.get(id))
        expect(others).toEqual(['owner', 'admin', 'member'])
    })

    test('reads more ids than one query takes', async () => {
        const unknown = Array.from({ length: 100 }, () => newId())
        const found = await activeUsers({ ids: [owner.id, ...unknown, member.id] })
        expect(idsOf(found)).toEqual(idsOf([owner, member]))
    })

    // The last test of the file: the others count the guests
    test('reads more users than one answer can have', async () => {
        copyGuest(CROWD - GUESTS)
        const found = await post<Reader[]>('probe-crowd', {})
        expect(found).toHaveLength(CROWD)
        expect(new Set(idsOf(found)).size).toBe(CROWD)
        expect(found.every(({ role }) => role === 'guest')).toBe(true)
    })
})
