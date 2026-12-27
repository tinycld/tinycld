import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import {
    finishReportCheck,
    settleJobs,
    startWithJobs,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// The `hooks.offboard` of core with all its parts, and what Ferrobase takes away beside it. `automation/offboard.test.ts`
// has the cases of the rules, and `notify/deleted-user.test.ts` those of the notifications.

const SCHEMA = `
import { collection, defineSchema, relation, text } from '@ferrobase/client/schema'
export default defineSchema({
    parts: collection({
        fields: {
            title: text(),
            author: relation('users', { onDelete: 'setNull' }),
            owner: relation('users', { onDelete: 'setNull', offboard: 'reassign' }),
        },
    }),
})
`
const REFUSAL = 'This person holds the only key. Give the key to another person first.'
const SERVER = `
import { hooks, reject, routes } from 'ferrobase:server'

// It runs after core, so the refusal must take the work of core back
hooks.offboard(({ options }) => {
    if (options.isRefused) throw reject('only_key', '${REFUSAL}')
    return { keysMoved: 2 }
})

const open = { public: true }
routes.post('/create', async (request, { admin: { db } }) => {
    const { collection, record } = await request.json()
    await db.create(collection, record)
    return Response.json(null)
}, open)
routes.post('/update', async (request, { admin: { db } }) => {
    const { collection, id, set } = await request.json()
    await db.update(collection, id, set)
    return Response.json(null)
}, open)
routes.post('/find', async (request, { admin: { db } }) => {
    const { collection, where } = await request.json()
    return Response.json(await db.find(collection, { where }))
}, open)
`

// Ferrobase runs the hooks of a phase in the order of the package names, so this one runs before the one of core
const ALPHA = {
    '../alpha/manifest.ts': `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'alpha',
    version: '1.0.0',
    description: 'Alpha',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`,
    '../alpha/server/index.ts': `
import { hooks } from 'ferrobase:server'

hooks.offboard(({ to }) => ({ guests: to?.role === 'guest' ? 1 : 0 }))
`,
}

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
/** The server makes its data directory there. */
let directory: string

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER, ...ALPHA })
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
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    if (directory) rmSync(directory, { recursive: true, force: true })
})

const post = <Answer>(path: string, body: object): Promise<Answer> =>
    withLog(server, async () => {
        const answer = await server.fetch(`/api/widgets/${path}`, {
            method: 'POST',
            body: JSON.stringify(body),
        })
        const text = await answer.text()
        expect(answer.status, text).toBe(200)
        return JSON.parse(text)
    })

const find = (collection: string, where: object) => post<Row[]>('find', { collection, where })

async function create(collection: string, values: Row): Promise<string> {
    const id = newId()
    await post('create', { collection, record: { id, ...values } })
    return id
}

interface Removal {
    to?: { id: string }
    isDryRun?: boolean
    isRefused?: boolean
}

async function remove(by: SignedInClient, path: string, { to, isDryRun, isRefused }: Removal = {}) {
    const query = new URLSearchParams({
        ...(to && { transferTo: to.id }),
        ...(isDryRun && { dryRun: 'true' }),
    })
    const answer = await by.fetch(`/api/auth/${path}?${query}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ options: { isRefused: isRefused === true } }),
    })
    const result = { status: answer.status, body: await answer.json() }
    await settleJobs(server)
    return result
}

function removeUser(leaver: SignedInClient, given?: Removal) {
    // The end of the session is an error of an open connection
    leaver.connection.close()
    return remove(boss, `admin/users/${leaver.id}`, given)
}

const rule = (owner: string, scope: string) => ({
    id: newId(),
    name: 'r',
    scope,
    owner,
    trigger_ref: 'core:manual',
    trigger_config: {},
    conditions: { match: 'all', groups: [] },
    actions: [
        { uid: 'a', ref: 'core:post-webhook', params: { url: 'https://example.org', secret: 's' } },
    ],
})
const notification = (user: string, title: string, is_read: boolean) => ({
    user,
    package: 'widgets',
    type: 'widgets_ready',
    title,
    is_read,
    is_dismissed: false,
    created_at: Date.now(),
})

/** An admin with one row of each kind that the parts of core look at. */
async function makeLeaver() {
    const leaver = await clients.signIn('admin')
    const user = leaver.id
    await post('update', { collection: 'users', id: user, set: { metadata: { isTester: true } } })
    await update(leaver, 'users', user, { avatar_color: 'pink', avatar_emoji: '🦊' })
    for (const pkg of ['widgets', 'gadgets']) {
        await insert(boss, 'core/org_pkg_access', { id: newId(), user, pkg, access: 'readonly' })
    }
    for (const scope of ['personal', 'org']) {
        await insert(leaver, 'core/rules', rule(user, scope))
    }
    const label = { id: newId(), name: 'mine', color: 'red', scope: 'personal', user }
    await insert(leaver, 'core/labels', label)
    const assignment = { label: label.id, user, collection: 'widgets/parts', record_id: 'x' }
    await insert(leaver, 'core/label_assignments', { id: newId(), ...assignment })
    const preference = { app: 'core', name: 'theme', value: 'dark' }
    await insert(leaver, 'core/user_preferences', { id: newId(), user, ...preference })
    await create('core/notifications', notification(user, 'Unread', false))
    await create('core/notifications', notification(user, 'Read', true))
    // The mention of the leaver in the notification of another person
    await create('core/notifications', notification(boss.id, `${user} left a comment`, false))
    await create('widgets/parts', { title: 'a part', author: user, owner: user })
    return leaver
}

async function stateOf({ id }: SignedInClient) {
    const of = (collection: string, field: string) => find(collection, { [field]: { _eq: id } })
    const rules = await of('core/rules', 'owner')
    const secrets = await find('core/rule_secrets', { rule: { _in: rules.map(({ id }) => id) } })
    return {
        account: (await of('users', 'id'))[0],
        access: await of('core/org_pkg_access', 'user'),
        rules,
        secrets,
        notifications: (await of('core/notifications', 'user')).map(({ title }) => title).sort(),
        ofOther: await find('core/notifications', { title: { _eq: `${id} left a comment` } }),
        labels: await of('core/labels', 'user'),
        assignments: await of('core/label_assignments', 'user'),
        preferences: await of('core/user_preferences', 'user'),
        authored: await of('widgets/parts', 'author'),
        owned: await of('widgets/parts', 'owner'),
    }
}

/** What no delete changes. */
const kept = ({
    ofOther,
    labels,
    assignments,
    preferences,
}: Awaited<ReturnType<typeof stateOf>>) => ({
    ofOther,
    labels,
    assignments,
    preferences,
})

describe('a user who is deleted', () => {
    test.each([
        ['by a manager, with a new owner', true, false],
        ['by a manager, with no new owner', false, false],
        ['by the user', false, true],
    ])('%s: access and secrets go, and the rest stays', async (_how, hasHeir, isSelf) => {
        const leaver = await makeLeaver()
        const heir = hasHeir ? await clients.signIn('admin') : undefined
        const before = await stateOf(leaver)
        expect(before.access).toHaveLength(2)
        expect(before.account.metadata).toEqual({ isTester: true })

        leaver.connection.close()
        const answer = isSelf ? await remove(leaver, 'me') : await removeUser(leaver, { to: heir })
        expect(answer).toMatchObject({
            status: 200,
            body: {
                dryRun: false,
                reassigned: hasHeir ? { 'widgets/parts.owner': 1 } : {},
                packages: {
                    core: { orgRulesMoved: hasHeir ? 1 : 0, personalRulesStopped: 1 },
                    widgets: { keysMoved: 2 },
                },
            },
        })

        const after = await stateOf(leaver)
        expect(kept(after)).toEqual(kept(before))
        expect(after.account).toMatchObject({
            name: before.account.name,
            avatar_color: 'pink',
            avatar_emoji: '🦊',
            metadata: null,
            deleted: true,
        })
        expect(after.access).toEqual([])
        expect(after.notifications).toEqual(['Read'])
        expect(after.rules.map(({ scope, enabled }) => [scope, enabled]).sort()).toEqual(
            hasHeir
                ? [['personal', false]]
                : [
                      ['org', false],
                      ['personal', false],
                  ]
        )
        // Only the secret of the personal rule goes
        expect(after.secrets).toHaveLength(hasHeir ? 0 : 1)
        expect(after.authored).toHaveLength(1)
        expect(after.owned).toHaveLength(hasHeir ? 0 : 1)
        expect((await leaver.fetch('/api/auth/sessions')).status).toBe(401)
    })

    test('a guest can get the work, but no rule of the organization', async () => {
        const leaver = await makeLeaver()
        const guest = await clients.signIn('guest')
        const before = await stateOf(leaver)
        const packages = {
            alpha: { guests: 1 },
            core: {
                orgRulesMoved: 0,
                orgRulesOff: 1,
                orgRulesNotMoved: 1,
                personalRulesStopped: 1,
            },
            widgets: { keysMoved: 2 },
        }
        for (const isDryRun of [true, false]) {
            expect(await removeUser(leaver, { to: guest, isDryRun })).toMatchObject({
                status: 200,
                body: {
                    dryRun: isDryRun,
                    reassigned: { 'widgets/parts.owner': 1 },
                    packages,
                },
            })
            if (isDryRun) expect(await stateOf(leaver)).toEqual(before)
        }

        const after = await stateOf(leaver)
        expect(kept(after)).toEqual(kept(before))
        expect(after.access).toEqual([])
        expect(after.owned).toEqual([])
        expect((await stateOf(guest)).owned).toHaveLength(1)
        // Both are still of the leaver, and the one of the organization keeps its secret
        expect(after.rules.map(({ enabled }) => enabled)).toEqual([false, false])
        expect(after.secrets).toHaveLength(1)
    })

    test('a user with no metadata and no level of access can go', async () => {
        const leaver = await clients.signIn('member')
        expect((await removeUser(leaver)).status).toBe(200)
        expect((await stateOf(leaver)).account).toMatchObject({ deleted: true, metadata: null })
    })
})

describe('a delete that does not end', () => {
    test('a dry run gives the counts and changes nothing', async () => {
        const leaver = await makeLeaver()
        const heir = await clients.signIn('admin')
        const before = await stateOf(leaver)
        const given = await removeUser(leaver, { to: heir, isDryRun: true })
        expect(given).toMatchObject({
            status: 200,
            body: {
                dryRun: true,
                reassigned: { 'widgets/parts.owner': 1 },
                packages: { core: { orgRulesMoved: 1 }, widgets: { keysMoved: 2 } },
            },
        })
        expect(await remove(leaver, 'me', { isDryRun: true })).toMatchObject({
            status: 200,
            body: { dryRun: true, reassigned: {} },
        })
        expect(await stateOf(leaver)).toEqual(before)
    })

    test('nobody but a live user who stays can get the work', async () => {
        const leaver = await makeLeaver()
        const disabled = await clients.signIn('member')
        // As in `removeUser`: the server ends the session of a user who is disabled
        disabled.connection.close()
        const set = await boss.fetch(`/api/auth/admin/users/${disabled.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ disabled: true }),
        })
        expect(set.status).toBe(200)
        const deleted = await clients.signIn('member')
        expect((await removeUser(deleted)).status).toBe(200)
        const before = await stateOf(leaver)
        const refused = { status: 400, body: { error: { code: 'transfer_target_invalid' } } }
        for (const to of [disabled, deleted, leaver, { id: newId() }]) {
            expect(await removeUser(leaver, { to })).toMatchObject(refused)
        }
        expect(await stateOf(leaver)).toEqual(before)
    })

    test('a refusal of a package gives its text to the caller and takes all back', async () => {
        const leaver = await makeLeaver()
        const heir = await clients.signIn('admin')
        const before = await stateOf(leaver)
        const detail = { package: 'widgets', reason: 'only_key', message: REFUSAL }
        const refused = { status: 409, body: { error: { code: 'offboard_refused', detail } } }
        const isRefused = true
        expect(await removeUser(leaver, { to: heir, isRefused })).toMatchObject(refused)
        expect(await removeUser(leaver, { isRefused })).toMatchObject(refused)
        expect(await remove(leaver, 'me', { isRefused })).toMatchObject(refused)
        expect(await removeUser(leaver, { isRefused, isDryRun: true })).toMatchObject(refused)
        expect(await stateOf(leaver)).toEqual(before)
    })
})

/** These are gone after the delete, because they are access or a secret. */
const GOES = [
    '_api_tokens.user',
    '_auth_tokens.user',
    '_credentials.user',
    '_oauth_identities.user',
    '_operator_grants.user',
    '_otp.user',
    '_pending.user',
    '_push_devices.user',
    '_recovery_codes.user',
    '_totp.user',
    // The random tag of the user, which the client keeps writes by
    '_user_tags.user',
    'app_passwords.user',
    'core_org_pkg_access.user',
    'core_report_shares.user',
    'group_members.user',
]
/** These go to the new owner. */
const MOVES = ['core_reports.owner', 'widgets_parts.owner']
/** These stay: history, or no access and no secret. */
const STAYS = [
    '_auth_events.user',
    '_impersonation_commits.user',
    // Of a sign-in with a provider that did not end. Ferrobase refuses its end for this user, and removes the row
    '_oauth_flows.user',
    // Ended, and with no secret
    '_sessions.user',
    // The answers of earlier writes of the client, for some days
    '_writes.user',
    'core_audit_logs.actor',
    'core_classifications.user',
    'core_classifier_labels.user',
    'core_classifier_requests.user',
    'core_comment_mentions.mentioned_user',
    'core_form_submission_files.uploaded_by',
    'core_label_assignments.user',
    'core_labels.user',
    // The read ones. `after.notifications` above has the unread ones
    'core_notifications.user',
    // Who published a report
    'core_reports.published_by',
    // The personal ones, which are off
    'core_rules.owner',
    'core_storage_usage.user',
    'core_terms_decisions.user',
    'core_user_preferences.user',
    'users.id',
    'widgets_parts.author',
]
/** The delete makes these, and they end by themselves: the later check of the rules, and the mark that they are done. */
const COMES = ['_jobs.key', '_jobs.payload', '_kv.key']

/** The values of a column that takes only some texts. */
const TEXT_OF: Record<string, string> = {
    access: 'full',
    decision: 'accepted',
    environment: 'production',
    platform: 'ios',
    role: 'viewer',
    scope: 'personal',
    spec: '{}',
}

/**
 * Columns with a default that needs another value. Each write of the server clears `published_by` of a report that is
 * not published, and the one-time check of the saved reports can write during the test.
 */
const ALSO_OF: Record<string, Record<string, number>> = { core_reports: { published: 1 } }

const text = (value: unknown) => String(value)

/** The columns that hold the id of a user: each relation to `users`, and `user` of the private tables of Ferrobase. */
function columnsOfUsers(database: DatabaseSync) {
    const tables = database.prepare("SELECT name FROM pragma_table_list WHERE type = 'table'").all()
    return (
        tables
            .map(({ name }) => text(name))
            .flatMap(table => {
                const relations = database
                    .prepare(
                        'SELECT "from" AS field FROM pragma_foreign_key_list(?) WHERE "table" = ?'
                    )
                    .all(table, 'users')
                const own = table.startsWith('_')
                    ? database
                          .prepare(
                              "SELECT name AS field FROM pragma_table_info(?) WHERE name = 'user'"
                          )
                          .all(table)
                    : []
                return [...relations, ...own].map(({ field }) => ({ table, field: text(field) }))
            })
            // The queue of the server: it empties itself
            .filter(({ table }) => table !== '_auth_changes')
            .sort((a, b) => `${a.table}.${a.field}`.localeCompare(`${b.table}.${b.field}`))
    )
}

type UserColumn = ReturnType<typeof columnsOfUsers>[number]

// A test cannot bind the name of a table. The names come from the schema of the database, not from a person
const holds = (database: DatabaseSync, { table, field }: UserColumn, user: string) =>
    database.prepare(`SELECT 1 FROM "${table}" WHERE "${field}" = ? LIMIT 1`).get(user) !==
    undefined

/** Each column of each table that has the id of the user, alone or in a text: also a column that is no relation. */
function placesWith(database: DatabaseSync, user: string): string[] {
    const columns = database
        .prepare(
            `SELECT t.name AS "table", c.name AS field FROM pragma_table_list t, pragma_table_info(t.name) c
            WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite%' AND t.name <> '_auth_changes'`
        )
        .all()
        .map(({ table, field }) => ({ table: text(table), field: text(field) }))
    const hasId = ({ table, field }: UserColumn) =>
        database
            .prepare(
                `SELECT 1 FROM "${table}" WHERE instr(CAST("${field}" AS TEXT), ?) > 0 LIMIT 1`
            )
            .get(user) !== undefined
    return columns.filter(hasId).map(addressOf)
}

const addressOf = ({ table, field }: UserColumn) => `${table}.${field}`
const sorted = (places: readonly string[]) => places.toSorted((a, b) => a.localeCompare(b))

/** A column of a time: with an old time, a clean-up of Ferrobase can remove the row during the test. */
const isTime = (name: string) => /^(at|created)$|_at$/.test(name)
const HOUR_MS = 3_600_000

const makeValue: Record<string, (name: string) => string | number | Buffer> = {
    TEXT: name => TEXT_OF[name] ?? newId(),
    INTEGER: name => (isTime(name) ? Date.now() + HOUR_MS : 1),
    BLOB: () => Buffer.from(newId()),
}

/** A row that names the user, with a value in each column that needs one. No rule and no hook runs. */
function addRow(database: DatabaseSync, { table, field }: UserColumn, user: string) {
    const needed = database
        .prepare(
            'SELECT name, type FROM pragma_table_info(?) WHERE "notnull" = 1 AND dflt_value IS NULL'
        )
        .all(table)
        .map(({ name, type }) => ({ name: text(name), type: text(type) }))
        .filter(({ name }) => name !== field)
    const row = {
        ...Object.fromEntries(needed.map(({ name, type }) => [name, makeValue[type](name)])),
        ...ALSO_OF[table],
        [field]: user,
    }
    const columns = Object.keys(row)
        .map(name => `"${name}"`)
        .join()
    const places = Object.keys(row)
        .map(() => '?')
        .join()
    database
        .prepare(`INSERT INTO "${table}" (${columns}) VALUES (${places})`)
        .run(...Object.values(row))
}

function withDatabase<Result>(run: (database: DatabaseSync) => Result): Result {
    const [path] = globSync(join(directory, '*/*/db/data.sqlite'))
    if (path === undefined) throw new Error(`the server has no database below ${directory}`)
    // A row of the test points at no real label, form or group
    const database = new DatabaseSync(path, { enableForeignKeyConstraints: false })
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        return run(database)
    } finally {
        database.close()
    }
}

const WHAT_TO_DO =
    'A column with the id of a user is not in the lists GOES, MOVES and STAYS, or a delete does another thing with it. Decide with "What offboard may delete" in CONVERSION.md what a delete does with the column. Then add it to the list, and to `offboardAccount` when it goes'

// The same for a new private table of Ferrobase after a change of the pin
test('each place that names a user is in the list of what goes, moves or stays', async () => {
    const leaver = await clients.signIn('member')
    const heir = await clients.signIn('member')
    // The runs of the `after` hooks of a new user, and their jobs, are rows with its id until they end
    await settleJobs(server)
    withDatabase(database => {
        for (const column of columnsOfUsers(database)) {
            if (!holds(database, column, leaver.id)) addRow(database, column, leaver.id)
        }
        const places = sorted(placesWith(database, leaver.id))
        expect(places, WHAT_TO_DO).toEqual(sorted([...GOES, ...MOVES, ...STAYS]))
    })
    // A job that writes these rows must not change the answer
    await finishReportCheck(server, boss)
    const { status, body } = await removeUser(leaver, { to: heir })
    expect(status, JSON.stringify(body)).toBe(200)
    withDatabase(database => {
        const places = sorted(placesWith(database, leaver.id))
        expect(places, WHAT_TO_DO).toEqual(sorted([...STAYS, ...COMES]))
        expect(placesWith(database, heir.id)).toEqual(expect.arrayContaining(MOVES))
        const { secrets } = database
            .prepare(
                `SELECT count(*) AS secrets FROM _sessions WHERE user = ? AND (ended_at IS NULL
                OR refresh_hash IS NOT NULL OR prev_hash IS NOT NULL OR family_key IS NOT NULL)`
            )
            .get(leaver.id) as { secrets: number }
        expect(secrets).toBe(0)
    })
})
