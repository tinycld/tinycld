import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { FIT_TEXT_CASES } from '@tinycld/core/server/internal/notify/fit-text-cases'
import type { Reader } from '@tinycld/core/server/internal/notify/kinds'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { failedHooksOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// These modules in the engine of the server, in routes of core. The engine has its own regular expressions, and only the
// database of a server has the limits of a read.

/** More than two pages of `PAGE_SIZE`. Not more: each guest costs time. */
const GUESTS = 5
const PAGE_SIZE = 2

const PROBE = `
import { routes } from 'ferrobase:server'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { FIT_TEXT_CASES } from '@tinycld/core/server/internal/notify/fit-text-cases'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { safePath } from '@tinycld/core/server/internal/notify/safe-path'

routes.get('/probe-texts', () => Response.json(
    FIT_TEXT_CASES.map(([, text, limits]) => fitText(text, limits))
), { public: true })
routes.post('/probe-paths', async request => Response.json(
    (await request.json()).map(safePath)
), { public: true })
routes.post('/probe-users', async (request, ctx) => {
    const { pageSize, ...where } = await request.json()
    return Response.json(await activeUsers(ctx.admin.db, where, pageSize))
}, { public: true })
`

let app: ScratchApp
let server: TestServer
let owner: SignedIn
let admin: SignedIn
let member: SignedIn
let disabled: SignedIn
let deleted: SignedIn

async function changeUser({ id }: SignedIn, method: string, body?: object) {
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    expect(answer.ok, await answer.text()).toBe(true)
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
    server = await startWithLog(logs, binary => startServer({ app: dir, binary, env: 'test' }))
    owner = await server.signIn({ role: 'owner' })
    admin = await server.signIn({ role: 'admin' })
    member = await server.signIn({ role: 'member' })
    disabled = await server.signIn({ role: 'admin' })
    deleted = await server.signIn({ role: 'admin' })
    await changeUser(disabled, 'PATCH', { disabled: true })
    await changeUser(deleted, 'DELETE')
    await Promise.all(Array.from({ length: GUESTS }, () => server.signIn({ role: 'guest' })))
    await server.hooks.settled()
    // `settled` also counts a hook that failed
    expect(failedHooksOf(logs)).toEqual([])
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function post<Result>(path: string, body: unknown): Promise<Result> {
    const answer = await server.fetch(`/api/core/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    const text = await answer.text()
    expect(answer.ok, text).toBe(true)
    return JSON.parse(text)
}

const activeUsers = (where: { roles?: string[]; ids?: string[] }, pageSize?: number) =>
    post<Reader[]>('probe-users', { ...where, pageSize })
const idsOf = (users: readonly { id: string }[]) => users.map(({ id }) => id).sort()

test('fits each text as in the unit test', async () => {
    const answer = await server.fetch('/api/core/probe-texts')
    expect(await answer.json()).toEqual(FIT_TEXT_CASES.map(([, , , expected]) => expected))
})

test('checks a path as in the unit test', async () => {
    const paths = ['/a/notestub/1?thread=2', '/a/%2e%2e/api', '/a/x\u0085', '/a\\x', '/abc']
    expect(await post('probe-paths', paths)).toEqual([paths[0], null, null, null, null])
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

    test('reads more than one page, by role and by id', async () => {
        const guests = idsOf(await activeUsers({ roles: ['guest'] }, PAGE_SIZE))
        expect(new Set(guests).size).toBe(GUESTS)
        expect(guests).toHaveLength(GUESTS)
        expect(idsOf(await activeUsers({ ids: guests }, PAGE_SIZE))).toEqual(guests)
        expect(await activeUsers({}, PAGE_SIZE)).toHaveLength(GUESTS + 3)
    })

    // The database refuses more than 100 values of one `_in`
    test('takes more than 100 ids', async () => {
        const nobody = (count: number) => Array.from({ length: count }, () => newId())
        const ids = [owner.id, ...nobody(120), admin.id, ...nobody(120), member.id]
        expect(idsOf(await activeUsers({ ids }))).toEqual(idsOf([owner, admin, member]))
    })

    test('the database takes the page of the app', async () => {
        expect(await activeUsers({})).toHaveLength(GUESTS + 3)
    })
})
