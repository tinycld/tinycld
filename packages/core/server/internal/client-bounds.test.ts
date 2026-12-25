// What a client can write is small enough for each read of the server. A job or a call has 16 MiB, and a client can write a
// text of almost 1 MiB in each field that has no bound. At the end of that memory, most often no `catch` runs. Sometimes one
// runs and gets `null`: see `docs/v1/call-memory.md`.

import { appendFileSync, globSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { SECRET_MAX } from '@tinycld/core/shared/internal/lib/automation/api'
import {
    CLASSIFIER_APP_MAX,
    CLASSIFIER_ASSIGN_WHEN_MAX,
    CLASSIFIER_LABELS_MAX,
    CLASSIFIER_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/classifier-limits'
import {
    CLASSIFIER_SETTINGS,
    type NumberSetting,
} from '@tinycld/core/shared/internal/lib/classifier-settings'
import {
    ASSIGNMENT_COLLECTION_MAX,
    ASSIGNMENT_RECORD_MAX,
    LABEL_COLOR_MAX,
    LABEL_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/label-limits'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// Each read is in a job, because the test can then see that the memory of the job was enough
const PROBE = `
import { jobs, kv, rpc } from 'ferrobase:server'
import { activePersons, ruleActor } from '@tinycld/core/server/internal/automation/owner'
import { groupsOf } from '@tinycld/core/server/internal/classifier/groups'
import { readLabels } from '@tinycld/core/server/internal/classifier/members'

const reads = {
    row: async (db, id) => (await db.get('users', id)).id,
    actor: ruleActor,
    active: activePersons,
    // As a step of the classifier, up to its request
    async labels(db, { app, users }) {
        const labelsOf = await readLabels(db, app, users)
        const members = users.map(id => ({ request: id, user: { id, role: 'member' }, labels: labelsOf(id, 'personal'), needsFull: true }))
        const { groups, tooLarge } = groupsOf(members, [{ users, metadata: { subject: 'x' }, body: 'x' }], 'metadata')
        return { labels: members.map(({ labels }) => labels.length), groups: groups.length, tooLarge: tooLarge.length }
    },
}
const makes = {
    // The rows of a person at the limit, with the longest texts
    async options(db, { app, user, count, assignWhen }) {
        const names = Array.from({ length: count }, (_, position) => 'option ' + position)
        await db.batch(names.map(name => ({ create: 'core/labels', record: { name, color: 'red', scope: 'personal', user } })))
        const labels = await db.find('core/labels', { where: { user: { _eq: user } } })
        await db.batch(labels.map(({ id, name }, position) => ({
            create: 'core/classifier_labels',
            record: { app, user, label: id, position, name, assign_when: assignWhen },
        })))
    },
    row: (db, { collection, record }) => db.create(collection, record),
}
jobs.define('probe-read', async ({ payload: { key, what, given }, db }) => {
    await kv.set(key, await reads[what](db, given))
}, { attempts: 1 })
jobs.define('probe-make', async ({ payload: { key, what, given }, db }) => {
    await kv.set(key, await makes[what](db, given).then(() => 'made', error => error.reason ?? String(error)))
}, { attempts: 1 })
rpc.define('core.probeBounds', ({ job, payload }) => jobs.enqueue(job, payload))
rpc.define('core.probeAnswer', key => kv.get(key))
rpc.define('core.probeCheck', async user => {
    await kv.delete('automation.deleted-owner-done:' + user)
    await jobs.enqueue('automation-deleted-owner', { user, check: 1 })
})
`

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'probe.ts'), PROBE)
    appendFileSync(join(core, 'index.ts'), "import './probe'\n")
    // Beside the app, so `app.remove()` removes it too
    logs = join(dirname(app.dir), 'logs')
    mkdirSync(logs)
    // The server makes its data directory there
    vi.stubEnv('TMPDIR', logs)
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    vi.unstubAllEnvs()
    clients = testClients(server)
    boss = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

async function inJob(job: string, what: string, given: unknown, expected?: string) {
    const key = newId()
    await boss.connection.call('core.probeBounds', { job, payload: { key, what, given } })
    await settleJobs(server, { expected })
    return boss.connection.call('core.probeAnswer', key)
}
const read = (what: string, given: unknown) => inJob('probe-read', what, given)
const make = (what: string, given: unknown) => inJob('probe-make', what, given)

/** Writes past the server: no path of the app does what these tests need. */
function setCell(
    cell: `users.${'metadata' | 'disabled' | 'deleted' | 'role'}` | 'core_classifier_labels.name',
    id: string,
    value: string | number
) {
    const [table, field] = cell.split('.')
    const [path = ''] = globSync(join(logs, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    // A trigger of `users` asks the server with it if its sign-in system writes the row
    database.function('ferrobase_auth_scope', () => 1)
    // Another one asks for the role that must keep one user, and with null it permits each write
    database.function('ferrobase_owner_role', () => null)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        database.prepare(`UPDATE ${table} SET ${field} = ? WHERE id = ?`).run(value, id)
    } finally {
        database.close()
    }
}

/**
 * Makes the row of a user so large that no job can read it. Each field that a user writes has or gets a bound of its own,
 * and these reads must not need it. One character that is not Latin makes the text two times as large in the memory.
 */
const makeLarge = (id: string) =>
    setCell('users.metadata', id, JSON.stringify({ text: `€${'a'.repeat(4_000_000)}` }))

const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })

describe('a user with a very large row', () => {
    let large: { id: string }

    beforeAll(async () => {
        large = await clients.signIn('member')
        makeLarge(large.id)
    })

    test('ends each job that reads the full row', async () => {
        expect(await inJob('probe-read', 'row', large.id, 'out_of_memory')).toBeNull()
    })

    test('does not stop the classifier for the others', async () => {
        const users = [boss.id, large.id, member.id]
        expect(await read('active', users)).toEqual(
            expect.arrayContaining([
                { id: boss.id, role: 'owner' },
                { id: large.id, role: 'member' },
                { id: member.id, role: 'member' },
            ])
        )
    })

    test('does not stop a rule', async () => {
        expect(await read('actor', { scope: 'personal', owner: large.id })).toEqual({
            id: large.id,
            role: 'member',
        })
    })

    test('has a clean-up after the delete, and its message has the name', async () => {
        const leaver = await clients.signIn('member')
        const name = (await rows(boss, 'users')).find(({ id }) => id === leaver.id)?.name
        const answer = await boss.fetch(`/api/auth/admin/users/${leaver.id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        })
        expect(answer.status, await answer.text()).toBe(200)
        await settleJobs(server)
        makeLarge(leaver.id)
        // As if the job of the delete had not come to its end
        await boss.connection.call('core.probeCheck', leaver.id)
        await settleJobs(server)
        const told = (await rows(boss, 'core/notifications')).map(({ body }) => String(body))
        expect(told).toContainEqual(expect.stringContaining(`the personal rules of “${name}”`))
    })
})

describe('who a rule acts as, and who gets a classification', () => {
    const NOT_ADMIN =
        'The author of this rule is not an admin any more. An admin must save it again.'
    const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'
    const people: Record<string, { id: string }> = {}

    beforeAll(async () => {
        for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
            people[role] = await clients.signIn(role)
            for (const state of ['disabled', 'deleted'] as const) {
                const person = await clients.signIn(role)
                // The server refuses it for an owner
                setCell(`users.${state}`, person.id, 1)
                people[`${state} ${role}`] = person
            }
        }
        people.nobody = { id: newId() }
        // The server refuses a role that the app does not have
        people['unknown role'] = await clients.signIn('member')
        setCell('users.role', people['unknown role'].id, 'chief')
    })

    // The role that the user has in a rule of the organization, and in a personal one or a classification
    type Case = [who: string, inOrg: string | null, inPersonal: string | null]
    const refusedStates = (role: string): Case[] => [
        [`disabled ${role}`, null, null],
        [`deleted ${role}`, null, null],
    ]
    const cases: Case[] = [
        ['owner', 'owner', 'owner'],
        ['admin', 'admin', 'admin'],
        ['member', null, 'member'],
        ['guest', null, null],
        ...['owner', 'admin', 'member', 'guest'].flatMap(refusedStates),
        ['nobody', null, null],
        ['unknown role', null, null],
    ]

    test.each(cases)('%s', async (who, inOrg, inPersonal) => {
        const { id } = people[who]
        expect(await read('actor', { scope: 'org', owner: id })).toEqual(
            inOrg === null ? { refused: NOT_ADMIN } : { id, role: inOrg }
        )
        expect(await read('actor', { scope: 'personal', owner: id })).toEqual(
            inPersonal === null ? { refused: NOT_ACTIVE } : { id, role: inPersonal }
        )
        expect(await read('active', [id])).toEqual(
            inPersonal === null ? [] : [{ id, role: inPersonal }]
        )
    })

    test('each person is there one time, and no ids give nobody', async () => {
        const [{ id: admin }, { id: person }] = [people.admin, people.member]
        expect(await read('active', [admin, admin, person, admin])).toEqual([
            { id: admin, role: 'admin' },
            { id: person, role: 'member' },
        ])
        expect(await read('active', [])).toEqual([])
    })
})

describe('the options of the classifier', () => {
    const option = (user: SignedInClient, label: string, values: Row = {}) => ({
        id: newId(),
        app: 'widgets',
        user: user.id,
        label,
        name: label,
        assign_when: 'always',
        position: 0,
        ...values,
    })
    async function newLabel(user: SignedInClient, values: Row = {}) {
        const label = { id: newId(), name: 'x', color: 'red', scope: 'personal', user: user.id }
        return (await insert(user, 'core/labels', { ...label, ...values })).id
    }

    test('have a limit for each app and person', async () => {
        const person = await clients.signIn('member')
        const given = { app: 'widgets', user: person.id, assignWhen: 'always' }
        expect(await make('options', { ...given, count: CLASSIFIER_LABELS_MAX })).toBe('made')
        const label = await newLabel(person)
        const tooMany = refused('too_many_labels', 'name')
        const row = option(person, label)
        await expect(insert(person, 'core/classifier_labels', row)).rejects.toMatchObject(tooMany)
        // Also for server code
        expect(
            await make('row', {
                collection: 'core/classifier_labels',
                record: option(person, label),
            })
        ).toBe('too_many_labels')

        // Another app and another person have a list of their own, and a full list can still change
        await insert(person, 'core/classifier_labels', option(person, label, { app: 'gadgets' }))
        await insert(member, 'core/classifier_labels', option(member, await newLabel(member)))
        const own = (await rows(person, 'core/classifier_labels'))
            .filter(({ app, user }) => app === 'widgets' && user === person.id)
            .map(({ id }) => String(id))
        expect(own).toHaveLength(CLASSIFIER_LABELS_MAX)
        await update(person, 'core/classifier_labels', own[0], { assign_when: 'never' })
        await expect(
            insert(person, 'core/classifier_labels', option(person, label))
        ).rejects.toMatchObject(tooMany)
        await remove(person, 'core/classifier_labels', own[0])
        await insert(person, 'core/classifier_labels', option(person, label))
    })

    test('of one write have the same limit', async () => {
        const person = await clients.signIn('member')
        const collection = 'core/classifier_labels'
        const tooMany = refused('too_many_labels', 'name')
        const add = (row: Row) => ({ op: 'insert' as const, collection, row })
        const labels: string[] = []
        while (labels.length <= CLASSIFIER_LABELS_MAX) labels.push(await newLabel(person))
        const all = labels.map(label => option(person, label))
        const [first, second] = all
        const last = all[CLASSIFIER_LABELS_MAX]
        const { connection } = person

        await expect(connection.write(all.map(add))).rejects.toMatchObject(tooMany)
        expect(await rows(person, collection)).toEqual([])
        await connection.write(all.slice(0, CLASSIFIER_LABELS_MAX).map(add))
        // The server sets the scope, so a false one opens no other list
        await expect(connection.write([add({ ...last, scope: 'other' })])).rejects.toMatchObject(
            tooMany
        )
        // The form saves a change of a full list like this
        await connection.write([{ op: 'delete', collection, id: first.id }, add(last)])

        // Two rows of another app come to a list with one free place
        const others = [first, second].map(({ label }) => option(person, label, { app: 'gadgets' }))
        await connection.write(others.map(add))
        await remove(person, collection, second.id)
        const set = { app: 'widgets' }
        const moves = others.map(({ id }) => ({ op: 'update' as const, collection, id, set }))
        await expect(connection.write(moves)).rejects.toMatchObject(tooMany)
        await connection.write(moves.slice(0, 1))
    })

    test('with a text that is too long now can still change', async () => {
        const person = await clients.signIn('member')
        const row = option(person, await newLabel(person))
        await insert(person, 'core/classifier_labels', row)
        const name = 'x'.repeat(CLASSIFIER_NAME_MAX + 1)
        setCell('core_classifier_labels.name', row.id, name)
        await update(person, 'core/classifier_labels', row.id, { position: 5 })
        await expect(
            update(person, 'core/classifier_labels', row.id, { name: `${name}x` })
        ).rejects.toMatchObject(refused('name_too_long', 'name'))
    })

    // The form tests with the same texts are in `taxonomy-schema.test.ts`
    test('have texts in which an emoji counts as two', async () => {
        const person = await clients.signIn('member')
        const collection = 'core/classifier_labels'
        const label = await newLabel(person)
        const texts = (name: number, assignWhen: number) => ({
            name: '😀'.repeat(name),
            assign_when: '😀'.repeat(assignWhen),
        })
        await expect(
            insert(person, collection, option(person, label, texts(40, 1000)))
        ).rejects.toMatchObject(refused('name_too_long', 'name'))
        await expect(
            insert(person, collection, option(person, label, texts(30, 1001)))
        ).rejects.toMatchObject(refused('assign_when_too_long', 'assign_when'))
        await insert(person, collection, option(person, label, texts(30, 1000)))
    })

    test('have a short name of the app', async () => {
        const person = await clients.signIn('member')
        const label = await newLabel(person)
        const at = 'a'.repeat(CLASSIFIER_APP_MAX)
        const row = option(person, label, { app: at })
        await insert(person, 'core/classifier_labels', row)
        const tooLong = refused('app_too_long', 'app')
        await expect(
            insert(person, 'core/classifier_labels', option(person, label, { app: `${at}a` }))
        ).rejects.toMatchObject(tooLong)
        await expect(
            update(person, 'core/classifier_labels', row.id, { app: `${at}a` })
        ).rejects.toMatchObject(tooLong)
    })

    test('of 50 persons at the limit fit in the memory of a job', async () => {
        const users: string[] = []
        const assignWhen = '€'.repeat(CLASSIFIER_ASSIGN_WHEN_MAX)
        for (let made = 0; made < 50; made += 1) {
            const { id: user } = await server.signIn({ role: 'member' })
            const given = { app: 'widgets', user, count: CLASSIFIER_LABELS_MAX, assignWhen }
            expect(await make('options', given)).toBe('made')
            users.push(user)
        }
        // The texts of each person are too many for the model, and no person stops the others
        expect(await read('labels', { app: 'widgets', users })).toEqual({
            labels: users.map(() => CLASSIFIER_LABELS_MAX),
            groups: 0,
            tooLarge: users.length,
        })
    }, 120_000)
})

describe('a setting of the classifier', () => {
    const setting = (name: string, value: Row[string]) => ({
        id: newId(),
        app: 'core',
        name,
        value,
    })

    test.each(
        Object.values<NumberSetting>(CLASSIFIER_SETTINGS)
    )('$name is a number in its limits', async ({ name, min, max, fallback }) => {
        const bad = refused('bad_setting', 'value')
        const above = max === Number.MAX_VALUE ? [] : [max + 0.01]
        for (const value of [
            min - 0.01,
            ...above,
            String(fallback),
            null,
            '',
            {},
            'x'.repeat(50_000),
        ]) {
            await expect(insert(boss, 'core/settings', setting(name, value))).rejects.toMatchObject(
                bad
            )
        }
        // The size of a setting is checked first, because that is the cheapest refusal
        await expect(
            insert(boss, 'core/settings', setting(name, 'x'.repeat(900_000)))
        ).rejects.toMatchObject(refused('value_too_large', 'value'))
        const row = await insert(boss, 'core/settings', setting(name, min))
        await update(boss, 'core/settings', String(row.id), { value: max })
        await expect(
            update(boss, 'core/settings', String(row.id), { value: 'much' })
        ).rejects.toMatchObject(bad)
        // Else its default comes back with no message
        await expect(
            update(boss, 'core/settings', String(row.id), { name: 'other' })
        ).rejects.toMatchObject(refused('bad_setting', 'name'))
        expect(
            await make('row', { collection: 'core/settings', record: setting(name, 'much') })
        ).toBe('bad_setting')
    })

    test('of another app or name can be a text', async () => {
        const { name } = CLASSIFIER_SETTINGS.budgetUsd
        await insert(boss, 'core/settings', { ...setting(name, 'text'), app: 'widgets' })
        await insert(boss, 'core/settings', setting('classifier.other', 'text'))
    })
})

describe('a label', () => {
    const label = (values: Row = {}) => ({
        id: newId(),
        name: 'Urgent',
        color: 'red',
        scope: 'shared',
        user: null,
        ...values,
    })

    test.each([
        ['name', LABEL_NAME_MAX],
        ['color', LABEL_COLOR_MAX],
    ])('has a short %s', async (field, max) => {
        const row = await insert(boss, 'core/labels', label({ [field]: 'x'.repeat(max) }))
        const long = { [field]: 'x'.repeat(max + 1) }
        const tooLong = refused('too_long', field)
        await expect(insert(boss, 'core/labels', label(long))).rejects.toMatchObject(tooLong)
        await expect(update(boss, 'core/labels', row.id, long)).rejects.toMatchObject(tooLong)
        expect(await make('row', { collection: 'core/labels', record: label(long) })).toBe(
            'too_long'
        )
    })

    // The form tests with the same texts are in `label-schema.test.ts`
    test.each([
        ['name', 30, 40],
        ['color', 16, 17],
    ])('has a %s in which an emoji counts as two', async (field, most, tooMany) => {
        await insert(boss, 'core/labels', label({ [field]: '😀'.repeat(most) }))
        await expect(
            insert(boss, 'core/labels', label({ [field]: '😀'.repeat(tooMany) }))
        ).rejects.toMatchObject(refused('too_long', field))
    })

    test.each([
        ['collection', ASSIGNMENT_COLLECTION_MAX],
        ['record_id', ASSIGNMENT_RECORD_MAX],
    ])('is on a record with a short %s', async (field, max) => {
        const { id } = await insert(boss, 'core/labels', label())
        const assignment = (values: Row) => ({
            id: newId(),
            label: id,
            user: member.id,
            collection: 'widgets/parts',
            record_id: newId(),
            ...values,
        })
        const at = assignment({ [field]: 'x'.repeat(max) })
        await insert(member, 'core/label_assignments', at)
        const long = { [field]: 'x'.repeat(max + 1) }
        const tooLong = refused('too_long', field)
        await expect(
            insert(member, 'core/label_assignments', assignment(long))
        ).rejects.toMatchObject(tooLong)
        await expect(update(member, 'core/label_assignments', at.id, long)).rejects.toMatchObject(
            tooLong
        )
    })
})

describe('an action of a rule', () => {
    const rule = (values: { uid?: string; secret?: string }) => ({
        id: newId(),
        name: 'r',
        scope: 'personal',
        owner: member.id,
        trigger_ref: 'core:manual',
        trigger_config: {},
        conditions: { match: 'all', groups: [] },
        actions: [
            {
                uid: values.uid ?? 'a',
                ref: 'core:post-webhook',
                params: { url: 'https://example.org', secret: values.secret ?? 's' },
            },
        ],
    })

    test('has a secret of a limited length', async () => {
        const at = rule({ secret: 'x'.repeat(SECRET_MAX) })
        await insert(member, 'core/rules', at)
        const long = rule({ secret: 'x'.repeat(SECRET_MAX + 1) })
        const tooLong = refused('secret_too_long', 'actions.0.params.secret')
        await expect(insert(member, 'core/rules', long)).rejects.toMatchObject(tooLong)
        const { actions } = long
        await expect(update(member, 'core/rules', at.id, { actions })).rejects.toMatchObject(
            tooLong
        )
    })

    test('has a short id', async () => {
        await insert(member, 'core/rules', rule({ uid: 'x'.repeat(64) }))
        await expect(
            insert(member, 'core/rules', rule({ uid: 'x'.repeat(65) }))
        ).rejects.toMatchObject({ code: 'rejected', field: 'actions.0.uid' })
    })
})
