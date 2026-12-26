import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    finishReportCheck,
    settleJobs,
    startWithJobs,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// The order of the checks and the writes in the `hooks.offboard` of core. The rollback of a refusal hides each write, so
// the rows alone cannot show the order: hooks log each write that starts.
const SERVER = `
import { hooks, log, routes } from 'ferrobase:server'

for (const collection of ['core/rules', 'core/reports']) {
    hooks.before(collection, 'update', ({ record }) => log.warn('widgets.write', collection + ' ' + record.id))
}
hooks.before('core/report_shares', 'delete', ({ record }) => log.warn('widgets.write', 'core/report_shares ' + record.id))

routes.post('/create', async (request, { admin: { db } }) => {
    const { collection, record } = await request.json()
    await db.create(collection, record)
    return Response.json(null)
}, { public: true })
`

/** The limits in the copy of the app, so that few rows pass them. */
const MOST_RULES = 4
const MOST_REPORTS = 4
const MOST_CHARACTERS = 20_000

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let directory: string

function change(path: string, from: string, to: string) {
    const file = join(app.dir, 'packages/core/server/internal', path)
    const text = readFileSync(file, 'utf8')
    expect(text.split(from)).toHaveLength(2)
    writeFileSync(file, text.replace(from, to))
}

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    change('automation/limits.ts', 'const MOST_ORG = 5_000\n', `const MOST_ORG = ${MOST_RULES}\n`)
    change('automation/limits.ts', 'size: 8_000_000,', `size: ${MOST_CHARACTERS},`)
    change('reports/offboard.ts', 'MOST_MOVED = 3_000', `MOST_MOVED = ${MOST_REPORTS}`)
    directory = mkdtempSync(join(tmpdir(), 'tinycld-order-'))
    // The server makes its data directory there
    vi.stubEnv('TMPDIR', directory)
    try {
        server = await startWithJobs(() =>
            startWithLog(directory, binary => startServer({ app: app.dir, binary, env: 'test' }))
        )
    } finally {
        vi.unstubAllEnvs()
    }
    clients = testClients(server)
    boss = await clients.signIn('owner')
    await finishReportCheck(server, boss)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

const create = (collection: string, record: Row) =>
    withLog(server, async () => {
        const answer = await server.fetch('/api/widgets/create', {
            method: 'POST',
            body: JSON.stringify({ collection, record: { id: newId(), ...record } }),
        })
        expect(answer.status).toBe(200)
    })

interface Work {
    rules: number
    /** The characters of the text of each rule. */
    characters?: number
    reports: number
}

/** An admin with a personal rule and its secret, a share, a draft and an unread notification too. */
async function makeLeaver({ rules, characters = 1, reports }: Work) {
    const leaver = await clients.signIn('admin')
    const user = leaver.id
    const report = (values: Row) => {
        const row = { id: newId(), owner: user, title: 'r', spec: { source: 'widgets.orders' } }
        return insert(leaver, 'core/reports', { ...row, ...values })
    }
    const rule = (scope: string, action: Row) =>
        insert(leaver, 'core/rules', {
            id: newId(),
            name: 'r',
            scope,
            owner: user,
            trigger_ref: 'core:manual',
            actions: [{ uid: 'a', ...action }],
        })
    const title = 'x'.repeat(characters)
    for (let made = 0; made < rules; made++) {
        await rule('org', { ref: 'core:notify', params: { title } })
    }
    const params = { url: 'https://example.org', secret: 's3cret' }
    await rule('personal', { ref: 'core:post-webhook', params })
    for (let made = 0; made < reports; made++) await report({ published: true })
    const draft = await report({})
    await insert(leaver, 'core/report_shares', {
        id: newId(),
        report: draft.id,
        user: boss.id,
        role: 'viewer',
    })
    const ofBoss = { id: newId(), owner: boss.id, title: 'r', spec: { source: 'widgets.orders' } }
    await insert(boss, 'core/reports', ofBoss)
    await insert(boss, 'core/report_shares', {
        id: newId(),
        report: ofBoss.id,
        user,
        role: 'viewer',
    })
    await insert(boss, 'core/org_pkg_access', { id: newId(), user, pkg: 'x', access: 'readonly' })
    await create('core/notifications', {
        user,
        package: 'widgets',
        type: 'widgets_ready',
        title: 'Unread',
        is_read: false,
        is_dismissed: false,
        created_at: Date.now(),
    })
    return leaver
}

const TABLES = [
    'core_rules',
    'core_rule_secrets',
    'core_reports',
    'core_report_shares',
    'core_notifications',
    'core_org_pkg_access',
    'users',
]

/** Each full row of these tables, as the database has it. */
function everyRow(): Record<string, Row[]> {
    const [path] = globSync(join(directory, '*/*/db/data.sqlite'))
    if (path === undefined) throw new Error(`the server has no database below ${directory}`)
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        return Object.fromEntries(
            TABLES.map(table => [
                table,
                database.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Row[],
            ])
        )
    } finally {
        database.close()
    }
}

const writesOf = (collection: string) =>
    linesOf(directory, 'widgets.write', `${collection} `).length
const writes = () => ({
    rules: writesOf('core/rules'),
    reports: writesOf('core/reports'),
    shares: writesOf('core/report_shares'),
})
type Writes = ReturnType<typeof writes>
const since = (start: Writes): Writes => {
    const end = writes()
    return {
        rules: end.rules - start.rules,
        reports: end.reports - start.reports,
        shares: end.shares - start.shares,
    }
}

async function remove({ id }: SignedInClient, isDryRun: boolean) {
    const answer = await boss.fetch(`/api/auth/admin/users/${id}?dryRun=${isDryRun}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    return { status: answer.status, body: await answer.json() }
}

/** The dry run and the delete refuse, and each row stays. Gives the writes that started in each of the two. */
async function refuse(work: Work, reason: string) {
    const leaver = await makeLeaver(work)
    await settleJobs(server)
    const before = everyRow()
    for (const table of TABLES) expect(before[table]?.length, table).toBeGreaterThan(0)
    const started: Writes[] = []
    for (const isDryRun of [true, false]) {
        const start = writes()
        expect(await remove(leaver, isDryRun)).toMatchObject({
            status: 409,
            body: { error: { code: 'offboard_refused', detail: { package: 'core', reason } } },
        })
        started.push(since(start))
    }
    await settleJobs(server)
    expect(everyRow()).toEqual(before)
    return started
}

const NOTHING: Writes = { rules: 0, reports: 0, shares: 0 }

test('too many rules are refused before each write', async () => {
    const started = await refuse({ rules: MOST_RULES + 1, reports: 2 }, 'too_many_rules')
    expect(started).toEqual([NOTHING, NOTHING])
})

test('exactly the most rules pass', async () => {
    const leaver = await makeLeaver({ rules: MOST_RULES, reports: 0 })
    await settleJobs(server)
    leaver.connection.close()
    const start = writes()
    expect(await remove(leaver, false)).toMatchObject({
        status: 200,
        body: { packages: { core: { orgRulesOff: MOST_RULES } } },
    })
    expect(since(start).rules).toBe(MOST_RULES)
    await settleJobs(server)
})

test('too many reports are refused before each write', async () => {
    const started = await refuse({ rules: 2, reports: MOST_REPORTS + 1 }, 'too_many_reports')
    expect(started).toEqual([NOTHING, NOTHING])
})

// The third rule is over the limit of the characters, which shows only at its write
test('rules that are too large are refused after writes of rules, and before each write of a report', async () => {
    const work = { rules: 3, characters: 0.45 * MOST_CHARACTERS, reports: 2 }
    const started = await refuse(work, 'too_many_rules')
    const ofRules = { ...NOTHING, rules: 3 }
    expect(started).toEqual([ofRules, ofRules])
})

// Without this, the tests above pass also when no write gets into the log
test('a dry run writes all and takes it back, and the delete gives the same counts', async () => {
    const leaver = await makeLeaver({ rules: 2, reports: 3 })
    await settleJobs(server)
    const before = everyRow()
    const start = writes()
    const answer = {
        status: 200,
        body: {
            packages: {
                core: {
                    orgRulesOff: 2,
                    personalRulesStopped: 1,
                    reportsMoved: 3,
                    reportSharesRemoved: 1,
                    draftsKept: 1,
                },
            },
        },
    }
    expect(await remove(leaver, true)).toMatchObject(answer)
    expect(since(start)).toEqual({ rules: 2, reports: 3, shares: 1 })
    await settleJobs(server)
    expect(everyRow()).toEqual(before)
    // The end of the session is an error of an open connection
    leaver.connection.close()
    expect(await remove(leaver, false)).toMatchObject(answer)
    await settleJobs(server)
    expect(everyRow()).not.toEqual(before)
})
