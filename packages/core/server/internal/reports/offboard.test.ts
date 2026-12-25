import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    remove,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    makeScratchApp,
    type ScratchApp,
    setOffboardClock,
} from '@tinycld/core/server/internal/scratch-app'
import { linesOf, logOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { finishReportCheck } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// Each delete goes through the `hooks.offboard` of core. The probe makes rows that no client can make and reads each
// row. It also calls the function for a delete that the harness cannot make: no actor and no seed, with a live leaver
const PROBE = `
import { jobs, log, reject, rpc } from 'ferrobase:server'
import { offboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { removeDrafts } from '@tinycld/core/server/internal/reports/drafts'
import { offboardReports } from '@tinycld/core/server/internal/reports/offboard'

// The job of the drafts with a time of its own. A job, because only there a transaction has a key
jobs.define('probe-drafts', ({ payload: { user, time }, db }) =>
    removeDrafts({ user }, db, { jobs, log }, time)
)

// The same job, with a change of another person between its read of the drafts and its first write
jobs.define('probe-drafts-late', ({ payload: { user, changes }, db }) => {
    let isChanged = false
    const late = {
        aggregate: (...given) => db.aggregate(...given),
        find: (...given) => db.find(...given),
        transaction: async (run, options) => {
            if (!isChanged) {
                isChanged = true
                await db.transaction(tx => tx.batch(changes), { key: 'probe-change-of-the-drafts' })
            }
            return db.transaction(run, options)
        },
    }
    return removeDrafts({ user }, late, { jobs, log })
})

rpc.define('core.probeReports', async ({ op, collection, record, writes, args, endsAtMove, user, time, changes }, ctx) => {
    const db = ctx.admin.db
    if (op === 'removeDraftsLate') return jobs.enqueue('probe-drafts-late', { user, changes })
    if (op === 'removeDrafts') return jobs.enqueue('probe-drafts', { user, ...(time !== undefined && { time }) })
    if (op === 'create') return db.create(collection, record)
    if (op === 'batch') return db.transaction(tx => tx.batch(writes))
    if (op === 'find') return db.find(collection)
    return db.transaction(async tx => {
        const deadline = offboardDeadline({ remover: null, to: args.to })
        let isWriting = false
        if (!endsAtMove) return (await offboardReports({ ...args, db: tx, deadline }))()
        let written = 0
        // The time ends at the first write. It does not pass here: a function has less time than an offboard
        const write = await offboardReports({
            ...args,
            // The runtime lets nobody change \`tx\`
            db: {
                get: (...given) => tx.get(...given),
                find: (...given) => tx.find(...given),
                aggregate: (...given) => tx.aggregate(...given),
                batch: some => {
                    written += some.length
                    return tx.batch(some)
                },
            },
            deadline: {
                left: () => (isWriting ? 0 : deadline.left()),
                check: () => {
                    if (isWriting) throw reject('too_much_work', written + ' written')
                    deadline.check()
                },
            },
        })
        isWriting = true
        return write()
    })
})
`

// Its hook runs after the `before` hook of core, because the order is that of the names. The delete has no write yet, and
// the log says how many reports the leaver still has
const WIDGETS = `
import { hooks, log } from 'ferrobase:server'

hooks.offboard.before(async ({ user, db }) => {
    const [all] = await db.aggregate('core/reports', {
        where: { owner: { _eq: user.id } },
        measures: [{ fn: 'count', as: 'reports' }],
    })
    log.warn('widgets.before', user.id + ' still has ' + all.values.reports + ' reports')
})
`

const SELF_REFUSAL =
    'You own published reports, and no admin can take them. Ask the person who manages the server to remove your account.'
const OTHER_REFUSAL = 'This user owns published reports. Choose a person who takes them.'

const REPORTS = 'core/reports'
const SHARES = 'core/report_shares'
const SPEC = { source: 'widgets.orders' }

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'server/index.ts': WIDGETS })
    addPage(app)
    // This file checks what moves, and `deadline.test.ts` checks the limit of the time
    setOffboardClock(app)
    const directory = join(app.dir, 'packages/core/server')
    const entry = join(directory, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(directory, 'probe.ts'), PROBE)
})

afterAll(() => {
    app?.remove()
})

/**
 * A server with no user, and the calls of a test on it. The first call of `signIn` is the oldest account. With
 * `directory`, the log and the database of the server are there. `memoryMb` is the memory of the hooks, 128 if not given.
 */
async function start(directory?: string, memoryMb?: number) {
    const startOf = (binary: string) => startServer({ app: app.dir, binary, env: 'firstrun' })
    // The server makes its data directory below it
    if (directory !== undefined) vi.stubEnv('TMPDIR', directory)
    if (memoryMb !== undefined) {
        vi.stubEnv('FERROBASE_SERVER_CODE_RUNTIME_MEMORY_MB', String(memoryMb))
    }
    const server: TestServer = await (directory === undefined
        ? startOf(app.binary)
        : startWithLog(directory, startOf))
    vi.unstubAllEnvs()
    const clients = testClients(server)
    let prober: SignedInClient | undefined
    let isChecked = false

    /** With the first owner or admin, it ends the one check of all reports, while there is none: some tests make 10,000. */
    async function signIn(...args: Parameters<typeof clients.signIn>) {
        const client = await clients.signIn(...args)
        if (!isChecked && (args[0] === 'owner' || args[0] === 'admin')) {
            isChecked = true
            await finishReportCheck(server, client)
        }
        return client
    }

    /** `by` must be a user that no test deletes. */
    const probeAs = (by: SignedInClient) => {
        prober = by
    }
    const probe = (args: Record<string, unknown>) => {
        if (prober === undefined) throw new Error('call `probeAs` first')
        return prober.connection.call('core.probeReports', args) as Promise<unknown>
    }
    const all = async (collection: string) => (await probe({ op: 'find', collection })) as Row[]
    const create = (collection: string, record: Row) => probe({ op: 'create', collection, record })

    async function report(owner: SignedInClient, values: Row = {}) {
        const id = newId()
        await create(REPORTS, {
            id,
            owner: owner.id,
            title: 'r',
            spec: SPEC,
            updated: Date.now(),
            ...values,
        })
        return id
    }
    async function share(reportId: string, target: Row) {
        const id = newId()
        await create(SHARES, { id, report: reportId, role: 'viewer', ...target })
        return id
    }
    const ownerOf = async (id: string) => (await all(REPORTS)).find(row => row.id === id)?.owner
    const shareIds = async (reportId: string) =>
        (await all(SHARES))
            .filter(row => row.report === reportId)
            .map(row => row.id)
            .sort()
    /** Each row, to see that nothing changed. */
    const everything = async () =>
        [...(await all(REPORTS)), ...(await all(SHARES))].sort((a, b) =>
            String(a.id).localeCompare(String(b.id))
        )

    /** The delete of `leaver` as `by`, or of the own account with no `by`. */
    async function removeUser(
        leaver: SignedInClient,
        by?: SignedInClient,
        to?: SignedInClient,
        isDryRun = false
    ) {
        // The end of the session is an error of an open connection
        if (!isDryRun) leaver.connection.close()
        const path = by ? `admin/users/${leaver.id}` : 'me'
        const query = `?dryRun=${isDryRun}${to ? `&transferTo=${to.id}` : ''}`
        const answer = await (by ?? leaver).fetch(`/api/auth/${path}${query}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        const result = { status: answer.status, body: await answer.json() }
        // The job that deletes the drafts must not write in the middle of the next step
        await server.jobs.idle()
        return result
    }

    async function stop() {
        clients.close()
        await server.stop()
    }

    return {
        signIn,
        probeAs,
        probe,
        create,
        report,
        share,
        all,
        ownerOf,
        shareIds,
        everything,
        remove: removeUser,
        stop,
    }
}

/** Runs `work` on the database of the server that `start` made with `directory`. */
function databaseIn<T>(directory: string, work: (database: DatabaseSync) => T): T {
    const [path] = globSync(join(directory, '*/db/data.sqlite'))
    if (path === undefined) throw new Error(`no server has its data in ${directory}`)
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 9000')
        return work(database)
    } finally {
        database.close()
    }
}

/**
 * Copies a report with its direct shares, until there are `count`. To make many or large rows with the server takes most of
 * the time of a test, and a slow machine can pass the time limit of a hook.
 */
function copyReport(directory: string, count: number, report: string) {
    databaseIn(directory, database => {
        database.exec('BEGIN IMMEDIATE')
        database.exec(`CREATE TEMP TABLE r AS SELECT * FROM core_reports WHERE id = '${report}'`)
        database.exec(
            `CREATE TEMP TABLE s AS SELECT * FROM core_report_shares WHERE report = '${report}'`
        )
        const users = database.prepare('SELECT user FROM s').all()
        // A shipped key is unique
        const nextReport = database.prepare(
            'UPDATE r SET id = ?1, shipped_key = CASE WHEN shipped_key IS NOT NULL THEN ?1 END'
        )
        const nextShare = database.prepare('UPDATE s SET id = ?, report = ? WHERE user = ?')
        const addReport = database.prepare('INSERT INTO core_reports SELECT * FROM r')
        const addShares = database.prepare('INSERT INTO core_report_shares SELECT * FROM s')
        for (let made = 1; made < count; made += 1) {
            const id = newId()
            nextReport.run(id)
            for (const { user } of users) nextShare.run(newId(), id, String(user))
            addReport.run()
            addShares.run()
        }
        database.exec('COMMIT')
    })
}

const counted = (
    reportsMoved: number,
    reportSharesRemoved: number,
    draftsKept: number,
    draftsRemoved = 0
) => ({
    status: 200,
    body: { packages: { core: { reportsMoved, reportSharesRemoved, draftsKept, draftsRemoved } } },
})

describe('the reports of a user who is deleted', () => {
    let org: Awaited<ReturnType<typeof start>>
    let disabledAdmin: SignedInClient
    let deletedAdmin: SignedInClient
    let olderAdmin: SignedInClient
    let youngAdmin: SignedInClient
    let boss: SignedInClient
    let other: SignedInClient

    beforeAll(async () => {
        org = await start()
        disabledAdmin = await org.signIn('admin')
        deletedAdmin = await org.signIn('admin')
        olderAdmin = await org.signIn('admin')
        youngAdmin = await org.signIn('admin')
        boss = await org.signIn('owner')
        other = await org.signIn('member')
        org.probeAs(boss)
        disabledAdmin.connection.close()
        const disabled = await boss.fetch(`/api/auth/admin/users/${disabledAdmin.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ disabled: true }),
        })
        expect(disabled.status).toBe(200)
        expect((await org.remove(deletedAdmin, boss)).status).toBe(200)
    })

    afterAll(async () => {
        await org?.stop()
    })

    /** A draft, a published report and a shipped report that is not published, each with a share of `other`. */
    async function leaverWithReports() {
        const leaver = await org.signIn('member')
        const draft = await org.report(leaver)
        const published = await org.report(leaver, { published: true })
        const shipped = await org.report(leaver, { shipped_key: `widgets.${newId()}` })
        for (const id of [draft, published, shipped]) await org.share(id, { user: other.id })
        return { leaver, draft, published, shipped }
    }

    /** The entries of the audit log that say that the report was deleted. */
    const deletions = async (report: string) =>
        (await org.all('core/audit_logs')).filter(
            entry => entry.resource_id === report && entry.verb === 'deleted'
        )

    /** A report of `other` with a share of `person`. */
    async function sharedTo(person: SignedInClient) {
        const id = await org.report(other)
        await org.share(id, { user: person.id })
        return id
    }

    describe('with a new owner', () => {
        test('each report goes to that user, and the two direct shares go', async () => {
            const { leaver, draft, published, shipped } = await leaverWithReports()
            const heir = await org.signIn('member')
            for (const id of [draft, published]) await org.share(id, { user: heir.id })
            const ofOther = await sharedTo(leaver)
            const heirElsewhere = await sharedTo(heir)
            const keptShare = await org.shareIds(heirElsewhere)

            const answer = await org.remove(leaver, boss, heir)

            expect(answer).toMatchObject(counted(0, 3, 0))
            // Ferrobase counts the reports that its mark moved, so the function does not
            expect(answer.body.reassigned).toMatchObject({ 'core/reports.owner': 3 })
            for (const id of [draft, published, shipped]) {
                expect(await org.ownerOf(id)).toBe(heir.id)
                expect(await org.shareIds(id)).toHaveLength(1)
            }
            expect(await org.shareIds(ofOther)).toEqual([])
            expect(await org.shareIds(heirElsewhere)).toEqual(keptShare)
        })

        test('a member gets a published report', async () => {
            const leaver = await org.signIn('member')
            const published = await org.report(leaver, { published: true })
            const heir = await org.signIn('member')
            expect(await org.remove(leaver, boss, heir)).toMatchObject(counted(0, 0, 0))
            expect(await org.ownerOf(published)).toBe(heir.id)
        })

        test('a guest gets each report as a member does, also a published one', async () => {
            const { leaver, draft, published, shipped } = await leaverWithReports()
            const guest = await org.signIn('guest')
            await org.share(published, { user: guest.id })
            const answer = await org.remove(leaver, boss, guest)
            expect(answer).toMatchObject(counted(0, 1, 0))
            expect(answer.body.reassigned).toMatchObject({ 'core/reports.owner': 3 })
            for (const id of [draft, published, shipped]) {
                expect(await org.ownerOf(id)).toBe(guest.id)
                expect(await org.shareIds(id)).toHaveLength(1)
            }
            // What the dialog tells the manager
            const denied = { code: 'rule_denied' }
            await update(guest, REPORTS, published, { title: 'of a guest' })
            const share = { id: newId(), report: published, user: youngAdmin.id, role: 'viewer' }
            await insert(guest, SHARES, share)
            await expect(update(guest, REPORTS, draft, { published: true })).rejects.toMatchObject(
                denied
            )
            await remove(guest, REPORTS, draft)
            const kept = { code: 'rejected', reason: 'shipped' }
            await expect(remove(guest, REPORTS, shipped)).rejects.toMatchObject(kept)
            // A manager still has a way to take a published report away
            await remove(boss, REPORTS, published)
        })
    })

    describe('with no new owner', () => {
        // Before the tests that make a second owner. `boss` is the leaver of the call, so only admins can take them
        test('with no other owner, the oldest live admin takes them', async () => {
            const owners = (await org.all('users')).filter(row => row.role === 'owner')
            expect(owners.map(row => row.id)).toEqual([boss.id])
            const published = await org.report(boss, { published: true })
            const args = { user: { id: boss.id }, to: null, actor: null, self: false }
            await org.probe({ op: 'offboard', args })
            // `disabledAdmin` and `deletedAdmin` are older. A deleted user also has no role, so the filter `deleted` is a
            // second guard
            expect(await org.ownerOf(published)).toBe(olderAdmin.id)
        })

        test('a draft stays with its shares, and the others go to the actor', async () => {
            const { leaver, draft, published, shipped } = await leaverWithReports()
            await org.share(published, { user: youngAdmin.id })
            // With this share the draft stays
            await org.share(draft, { user: youngAdmin.id })
            const ofOther = await sharedTo(leaver)
            const draftShares = await org.shareIds(draft)

            const answer = await org.remove(leaver, youngAdmin)

            expect(answer).toMatchObject(counted(2, 2, 1))
            expect(await org.ownerOf(draft)).toBe(leaver.id)
            expect(await org.shareIds(draft)).toEqual(draftShares)
            expect(await org.ownerOf(published)).toBe(youngAdmin.id)
            expect(await org.ownerOf(shipped)).toBe(youngAdmin.id)
            expect(await org.shareIds(published)).toHaveLength(1)
            expect(await org.shareIds(shipped)).toHaveLength(1)
            expect(await org.shareIds(ofOther)).toEqual([])
        })

        test('the delete of the own account gives them to the oldest owner', async () => {
            const { leaver, draft, published } = await leaverWithReports()
            await org.signIn('owner')
            expect(await org.remove(leaver)).toMatchObject(counted(2, 0, 1))
            expect(await org.ownerOf(published)).toBe(boss.id)
            expect(await org.ownerOf(draft)).toBe(leaver.id)
        })

        test.each([
            ['the leaver', true, () => youngAdmin],
            ['no admin', false, () => other],
            ['a disabled admin', false, () => disabledAdmin],
        ] as const)('an actor who is %s does not get them', async (_name, self, actorOf) => {
            const leaver = await org.signIn('member')
            const published = await org.report(leaver, { published: true })
            const actor = { id: actorOf().id }
            const args = { user: { id: leaver.id }, to: null, actor, self }
            await org.probe({ op: 'offboard', args })
            expect(await org.ownerOf(published)).toBe(boss.id)
        })

        // `boss` is the leaver of the call here, so that another person is the first one
        test('an owner comes before an older admin', async () => {
            const published = await org.report(boss, { published: true })
            const owner = await org.signIn('owner')
            const owners = (await org.all('users'))
                .filter(row => row.role === 'owner' && row.id !== boss.id)
                .map(row => String(row.id))
                .sort()
            expect(owners).toContain(owner.id)
            const args = { user: { id: boss.id }, to: null, actor: null, self: false }
            await org.probe({ op: 'offboard', args })
            expect(await org.ownerOf(published)).toBe(owners[0])
        })

        test('the shares of a group do not change', async () => {
            const leaver = await org.signIn('member')
            const published = await org.report(leaver, { published: true })
            const draft = await org.report(leaver)
            const group = newId()
            await org.create('user_groups', { id: group, name: `Group ${group}` })
            await org.create('group_members', { id: newId(), group_id: group, user: leaver.id })
            await org.create('group_members', { id: newId(), group_id: group, user: boss.id })
            const shares = [
                await org.share(published, { group_id: group }),
                await org.share(draft, { group_id: group }),
            ]
            expect(await org.remove(leaver, boss)).toMatchObject(counted(1, 0, 1))
            expect(await org.shareIds(published)).toEqual([shares[0]])
            expect(await org.shareIds(draft)).toEqual([shares[1]])
        })

        test('a draft with no share is deleted, and a dry run only counts it', async () => {
            const leaver = await org.signIn('member')
            const group = newId()
            await org.create('user_groups', { id: group, name: `Group ${group}` })
            const alone = [await org.report(leaver), await org.report(leaver)]
            const shared = await org.report(leaver)
            await org.share(shared, { user: other.id })
            const ofGroup = await org.report(leaver)
            await org.share(ofGroup, { group_id: group })
            // A shipped report would come back, also when it is not published
            const shipped = await org.report(leaver, { shipped_key: `widgets.${newId()}` })
            const before = await org.everything()

            const dryRun = await org.remove(leaver, youngAdmin, undefined, true)

            expect(dryRun).toMatchObject(counted(1, 0, 2, 2))
            expect(await org.everything()).toEqual(before)

            expect(await org.remove(leaver, youngAdmin)).toMatchObject(counted(1, 0, 2, 2))
            const left = (await org.all(REPORTS)).map(row => row.id)
            for (const id of alone) expect(left).not.toContain(id)
            for (const id of [shared, ofGroup, shipped]) expect(left).toContain(id)
            expect(await org.ownerOf(shared)).toBe(leaver.id)

            for (const id of alone) {
                expect(await deletions(id)).toMatchObject([
                    { resource_type: REPORTS, actor: youngAdmin.id, resource_label: null },
                ])
            }
            expect(await deletions(shared)).toEqual([])
        })

        test('the delete of the own account deletes the drafts in the name of that person', async () => {
            const leaver = await org.signIn('member')
            const draft = await org.report(leaver)
            expect(await org.remove(leaver)).toMatchObject(counted(0, 0, 0, 1))
            expect((await org.all(REPORTS)).map(row => row.id)).not.toContain(draft)
            expect(await deletions(draft)).toMatchObject([{ actor: leaver.id }])
        })

        test('with a new owner no draft is deleted', async () => {
            const leaver = await org.signIn('member')
            const draft = await org.report(leaver)
            const heir = await org.signIn('member')
            expect(await org.remove(leaver, boss, heir)).toMatchObject(counted(0, 0, 0, 0))
            expect(await org.ownerOf(draft)).toBe(heir.id)
        })

        test('more reports and shares than one query takes go in one delete', async () => {
            const leaver = await org.signIn('member')
            const made = Array.from({ length: 105 }, () => newId())
            const rows = made.flatMap(id => [
                {
                    create: REPORTS,
                    record: {
                        id,
                        owner: leaver.id,
                        title: 'r',
                        spec: SPEC,
                        published: true,
                        updated: Date.now(),
                    },
                },
                {
                    create: SHARES,
                    record: { id: newId(), report: id, user: boss.id, role: 'viewer' },
                },
            ])
            // One write for all rows: a call for each row takes most of the time of a test
            await org.probe({ op: 'batch', writes: rows })
            expect(await org.remove(leaver, boss)).toMatchObject(counted(105, 105, 0))
            expect(await org.ownerOf(made[104] ?? '')).toBe(boss.id)
        })
    })
})

/** The seed of a package with the body `body`. */
const seedOf = (body: string) => `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    const person = email => ctx.users.create({ email, role: 'member', password: 'seed-password-1' })
    const report = (name, owner, published) =>
        ctx.db.create('core/reports', {
            id: ctx.id(name), owner, title: name, spec: { source: 'widgets.orders' }, published, updated: 1,
        })
    ${body}
})
`

/** A copy of the app with a seed and the hook, and one data directory. */
function seededApp(body: string) {
    const scratch = makeScratchApp({ 'seed.ts': seedOf(body) })
    addPage(scratch)
    const data = join(scratch.dir, '..', 'data')

    function rowsOf(sql: string) {
        const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
        try {
            return database.prepare(sql).all()
        } finally {
            database.close()
        }
    }

    return {
        run: () => scratch.run(['seed', '--env', 'test', '--data', data]),
        /** The next run has this body. */
        change: (next: string) =>
            writeFileSync(join(scratch.dir, 'packages/widgets/seed.ts'), seedOf(next)),
        reports: () =>
            rowsOf(
                `SELECT r.title, u.deleted, u.email FROM core_reports r
                JOIN users u ON u.id = r.owner ORDER BY r.title`
            ),
        people: () => rowsOf("SELECT email FROM users WHERE email LIKE '%@example.test'"),
        rowsOf,
        remove: scratch.remove,
    }
}

const HANDED_ON = { title: 'published', deleted: 0, email: 'user@tinycld.org' }
const KEPT = { title: 'draft', deleted: 1, email: null }
/** A share of the draft `draft` with the user of the organization. Without one, the delete of its owner deletes it. */
const SHARE = `
    const [other] = await ctx.db.find('users', { where: { email: { _eq: 'user@tinycld.org' } } })
    await ctx.db.create('core/report_shares', {
        id: ctx.id('share'), report: ctx.id('draft'), user: other.id, role: 'viewer',
    })`

// The clean-up of a seed deletes the user as above, and then removes the row. A report with that owner keeps the row
describe('a seed user who is taken out of the seed', () => {
    const BOTH = `
    for (const [name, published] of [['draft', false], ['published', true]]) {
        const user = await person(name + '@example.test')
        await report(name, user.id, published)
    }${SHARE}`
    let seeded: ReturnType<typeof seededApp>

    beforeAll(() => {
        seeded = seededApp(BOTH)
    })

    afterAll(() => {
        seeded?.remove()
    })

    test('the run passes, the shared draft keeps its row, and the published report has an heir', () => {
        expect(seeded.run()).not.toContain('seed_clean_kept')
        seeded.change('')

        // It warns at each run, until a person removes the report
        for (const _ of ['first', 'second']) {
            expect(seeded.run()).toContain('seed_clean_kept')
            expect(seeded.reports()).toEqual([KEPT, HANDED_ON])
        }
        expect(seeded.people()).toEqual([])
    })
})

describe('a seed that deletes a user with a shared draft report', () => {
    const MAKE = `
    const user = await person('leaver@example.test')
    await report('draft', user.id, false)
    await report('published', user.id, true)${SHARE}`
    const DELETE = `await ctx.users.delete('leaver@example.test')`
    const DRAFTS_FIRST = `
    const user = await ctx.users.get('leaver@example.test')
    if (user !== null) {
        const drafts = await ctx.db.find('core/reports', {
            where: { owner: { _eq: user.id }, published: { _eq: false }, shipped_key: { _is_null: true } },
        })
        for (const { id } of drafts) await ctx.db.delete('core/reports', id)
    }
    ${DELETE}`
    // A user who is marked deleted has no email, so the seed looks at the owner of each draft
    const REPAIR = `
    const drafts = await ctx.db.find('core/reports', { where: { published: { _eq: false } } })
    for (const { id, owner } of drafts) {
        if ((await ctx.db.get('users', owner)).deleted) await ctx.db.delete('core/reports', id)
    }
    ${DELETE}`

    let seeded: ReturnType<typeof seededApp>

    beforeEach(() => {
        seeded = seededApp(MAKE)
        seeded.run()
    })

    afterEach(() => {
        seeded?.remove()
    })

    test('it passes when the seed deletes the drafts first', () => {
        seeded.change(DRAFTS_FIRST)
        for (const _ of ['first', 'second']) {
            seeded.run()
            expect(seeded.reports()).toEqual([HANDED_ON])
            expect(seeded.people()).toEqual([])
        }
    })

    test('it passes with a draft that has no share', () => {
        seeded.change(`
    const user = await ctx.users.get('leaver@example.test')
    if (user !== null) await ctx.db.delete('core/report_shares', ctx.id('share'))
    ${DELETE}`)
        seeded.run()
        expect(seeded.reports()).toEqual([HANDED_ON])
        expect(seeded.people()).toEqual([])
    })

    // The delete commits before the removal of the row, so the failed run leaves the user marked deleted
    test('it fails with a shared draft, at each run, until a seed deletes the draft', () => {
        const restrict = /seed_failed[\s\S]*onDelete restrict/
        seeded.change(DELETE)
        for (const _ of ['first', 'second']) {
            expect(seeded.run).toThrow(restrict)
            expect(seeded.reports()).toEqual([KEPT, HANDED_ON])
        }
        // A seed that makes the user again must remove the old row first
        seeded.change(MAKE)
        expect(seeded.run).toThrow(restrict)

        seeded.change(REPAIR)
        seeded.run()
        expect(seeded.reports()).toEqual([HANDED_ON])
        expect(seeded.rowsOf('SELECT id FROM users WHERE deleted = 1')).toEqual([])
    })
})

// Ferrobase keeps one owner. So only an organization with no owner has no user who can take a report
describe('with no owner and no other admin', () => {
    let org: Awaited<ReturnType<typeof start>>
    let member: SignedInClient

    beforeAll(async () => {
        org = await start()
        member = await org.signIn('member')
        org.probeAs(member)
    })

    afterAll(async () => {
        await org?.stop()
    })

    async function loneAdmin() {
        const leaver = await org.signIn('admin')
        const draft = await org.report(leaver)
        const published = await org.report(leaver, { published: true })
        await org.share(published, { user: member.id })
        const ofMember = await org.report(member)
        await org.share(ofMember, { user: leaver.id })
        return { leaver, draft, published, ofMember }
    }

    test('a published report that nobody can take stops the delete, and nothing changes', async () => {
        const { leaver } = await loneAdmin()
        const before = await org.everything()
        const args = { user: { id: leaver.id }, to: null, actor: null, self: false }
        await expect(org.probe({ op: 'offboard', args })).rejects.toMatchObject({
            reason: 'reports_need_owner',
            message: OTHER_REFUSAL,
        })
        expect(await org.everything()).toEqual(before)
        expect(await org.remove(leaver)).toMatchObject({
            status: 409,
            body: {
                error: {
                    code: 'offboard_refused',
                    detail: {
                        package: 'core',
                        reason: 'reports_need_owner',
                        message: SELF_REFUSAL,
                    },
                },
            },
        })
        expect(await org.everything()).toEqual(before)
        expect((await org.all('users')).find(row => row.id === leaver.id)?.deleted).toBe(false)
    })

    test('a delete that takes too long is refused, and each report that it moved goes back', async () => {
        const { leaver } = await loneAdmin()
        await org.report(leaver, { published: true })
        const boss = await org.signIn('owner')
        const before = await org.everything()
        const args = { user: { id: leaver.id }, to: null, actor: { id: boss.id }, self: false }
        // The time ends after the first move, on each machine
        await expect(org.probe({ op: 'offboard', args, endsAtMove: true })).rejects.toMatchObject({
            reason: 'too_much_work',
        })
        expect(await org.everything()).toEqual(before)
        expect(await org.remove(leaver, boss, undefined, true)).toMatchObject(counted(2, 1, 0, 1))
    })

    test('a leaver with only drafts is not refused', async () => {
        const leaver = await org.signIn('member')
        await org.report(leaver)
        expect(await org.remove(leaver)).toMatchObject(counted(0, 0, 0, 1))
    })
})

// A `find` with no limit gives at most 10,000 rows, and fails above that
describe('more rows than one query gives', () => {
    const MANY = 10_001
    let org: Awaited<ReturnType<typeof start>>
    let boss: SignedInClient
    let author: SignedInClient
    let reader: SignedInClient
    let heir: SignedInClient
    let directory: string

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-reports-'))
        org = await start(directory)
        boss = await org.signIn('owner')
        author = await org.signIn('member')
        reader = await org.signIn('member')
        heir = await org.signIn('member')
        org.probeAs(boss)
        const report = await org.report(author)
        for (const { id: user } of [reader, heir]) await org.share(report, { user })
        copyReport(directory, MANY, report)
    })

    afterAll(async () => {
        await org?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    test('the end of the time is seen after a part of the shares', async () => {
        const args = { user: { id: reader.id }, to: { id: heir.id }, actor: { id: boss.id } }
        await expect(
            org.probe({ op: 'offboard', args: { ...args, self: false }, endsAtMove: true })
        ).rejects.toMatchObject({ reason: 'too_much_work', message: '1000 written' })
    })

    // The new owner has as many shares as the leaver, and owns none of these reports
    test('each share of a leaver goes, also when the new owner has as many', async () => {
        expect(await org.remove(reader, boss, heir)).toMatchObject(counted(0, MANY, 0))
    })

    test('each report of a leaver is read', async () => {
        expect(await org.remove(author, boss)).toMatchObject(counted(0, 0, MANY))
    })

    // An aggregate gives at most 1,000 groups, so the ids of the published reports come in more than one answer
    test('each published report goes, when they are more than one answer gives', async () => {
        const leaver = await org.signIn('admin')
        copyReport(directory, 1_500, await org.report(leaver, { published: true }))
        expect(await org.remove(leaver, boss)).toMatchObject(counted(1_500, 0, 0))
    })
})

// The hooks of a delete have little memory and time, and the spec of a report can be large. The memory here is 32 MiB, a
// quarter of the real one: so fewer reports prove the same, and a slow machine stays below the time limits
describe('the number of drafts that a removal deletes', () => {
    let org: Awaited<ReturnType<typeof start>>
    let owner: SignedInClient
    let admin: SignedInClient
    let otherAdmin: SignedInClient
    let member: SignedInClient
    let otherMember: SignedInClient
    let guest: SignedInClient

    const countOf = (by: SignedInClient, userId: string) =>
        by.connection.call('core.removalDrafts', { userId }) as Promise<{ drafts: number }>
    const refused = (reason: string) => ({ code: 'rejected', reason })

    beforeAll(async () => {
        org = await start()
        owner = await org.signIn('owner')
        admin = await org.signIn('admin')
        otherAdmin = await org.signIn('admin')
        member = await org.signIn('member')
        otherMember = await org.signIn('member')
        guest = await org.signIn('guest')
        org.probeAs(owner)
        // Two of the four are deleted: not the published report, and not the draft with a share
        await org.report(member)
        await org.report(member)
        await org.report(member, { published: true })
        await org.share(await org.report(member), { user: otherMember.id })
    })

    afterAll(async () => {
        await org?.stop()
    })

    test('an owner, an admin and the person get it', async () => {
        for (const by of [owner, admin, member]) {
            expect(await countOf(by, member.id)).toEqual({ drafts: 2 })
        }
        expect(await countOf(owner, admin.id)).toEqual({ drafts: 0 })
    })

    test('a member and a guest get it of nobody else', async () => {
        await expect(countOf(otherMember, member.id)).rejects.toMatchObject(refused('not_allowed'))
        await expect(countOf(guest, member.id)).rejects.toMatchObject(refused('not_allowed'))
        // Who cannot remove also learns not if the person is there
        await expect(countOf(member, newId())).rejects.toMatchObject(refused('not_allowed'))
        expect(await countOf(guest, guest.id)).toEqual({ drafts: 0 })
    })

    test('an admin does not get it of a person that an admin cannot remove', async () => {
        for (const id of [owner.id, otherAdmin.id]) {
            await expect(countOf(admin, id)).rejects.toMatchObject(refused('not_allowed'))
        }
    })

    test('a person who is not there is not found', async () => {
        await expect(countOf(owner, newId())).rejects.toMatchObject(refused('not_found'))
        const leaver = await org.signIn('member')
        expect((await org.remove(leaver, owner)).status).toBe(200)
        await expect(countOf(owner, leaver.id)).rejects.toMatchObject(refused('not_found'))
    })
})

describe('a user with large reports', () => {
    const TEXT = { source: 'widgets.orders', text: 'x'.repeat(120_000) }
    // Nearly as many small objects as one report can have. They need much more memory and time for each byte than a text
    const OBJECTS = { ...SPEC, rows: Array.from({ length: 9_900 }, () => ({})) }
    let org: Awaited<ReturnType<typeof start>>
    let boss: SignedInClient
    let directory: string

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-reports-'))
        org = await start(directory, 32)
        boss = await org.signIn('owner')
        org.probeAs(boss)
    })

    afterAll(async () => {
        await org?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    const draftsOf = async (leaver: SignedInClient) =>
        databaseIn(directory, database =>
            database
                .prepare('SELECT count(*) AS n FROM core_reports WHERE owner = ? AND published = 0')
                .get(leaver.id)
        )?.n

    // A read of the rows of all reports fails from 125 drafts, and a move of all in one batch from 254,000 objects.
    // The delete takes only the first drafts itself, and a job the rest
    test('150 large drafts are deleted, and 32 published reports move', async () => {
        const leaver = await org.signIn('member')
        copyReport(directory, 150, await org.report(leaver, { spec: TEXT }))
        copyReport(directory, 32, await org.report(leaver, { spec: OBJECTS, published: true }))
        // The count of the dialog reads no definition, so it passes in this memory too
        const count = await boss.connection.call('core.removalDrafts', { userId: leaver.id })
        expect(count).toEqual({ drafts: 150 })
        expect(await org.remove(leaver, boss)).toMatchObject(counted(32, 0, 0, 150))
        // `remove` waits for the job
        expect(await draftsOf(leaver)).toBe(0)
        // Each entry, also of the job, names the person who removed
        const named = databaseIn(directory, database =>
            database
                .prepare(
                    `SELECT count(*) AS n FROM core_audit_logs
                    WHERE verb = 'deleted' AND resource_type = 'core/reports' AND actor = ?`
                )
                .get(boss.id)
        )
        expect(named?.n).toBe(150)
    })

    // A job that stops, because its time ended or the server stopped, is made again by the next one
    test('the job for the drafts goes on where it was cut, and can run again', async () => {
        const leaver = await org.signIn('member')
        const heir = await org.signIn('member')
        expect((await org.remove(leaver, boss)).status).toBe(200)
        for (let made = 0; made < 3; made += 1) await org.report(leaver)
        const shared = await org.report(leaver)
        await org.share(shared, { user: heir.id })
        const run = (time?: number) => org.probe({ op: 'removeDrafts', user: leaver.id, time })
        expect(await draftsOf(leaver)).toBe(4)

        // With no time, a run deletes one draft and makes the job for the rest
        await run(0)

        await expect.poll(() => draftsOf(leaver), { timeout: 4_000 }).toBe(1)
        await run()
        // Not `ownerOf`: it reads each row, and these reports are larger than this memory
        const left = databaseIn(directory, database =>
            database.prepare('SELECT owner FROM core_reports WHERE id = ?').get(shared)
        )
        expect(left?.owner).toBe(leaver.id)
    })

    test('the job keeps a draft that got a share or was published after its read', async () => {
        const leaver = await org.signIn('member')
        const reader = await org.signIn('member')
        expect((await org.remove(leaver, boss)).status).toBe(200)
        const [shared, published, left] = [
            await org.report(leaver),
            await org.report(leaver),
            await org.report(leaver),
        ]
        const changes = [
            {
                create: SHARES,
                record: { id: newId(), report: shared, user: reader.id, role: 'viewer' },
            },
            { update: REPORTS, id: published, set: { published: true } },
        ]
        await org.probe({ op: 'removeDraftsLate', user: leaver.id, changes })

        const idsLeft = () =>
            databaseIn(directory, database =>
                database
                    .prepare('SELECT id FROM core_reports WHERE owner = ?')
                    .all(leaver.id)
                    .map(row => String(row.id))
                    .sort()
            )
        // The draft that nobody changed goes, so the job did its work
        await expect.poll(idsLeft, { timeout: 4_000 }).not.toContain(left)
        expect(idsLeft()).toEqual([shared, published].sort())
    })

    test('the job deletes nothing of a user who is not deleted', async () => {
        const person = await org.signIn('member')
        await org.report(person)
        await org.probe({ op: 'removeDrafts', user: person.id })
        // A wrong delete would come within this time: the test above waits for one
        await new Promise(resolve => setTimeout(resolve, 1_000))
        expect(await draftsOf(person)).toBe(1)
    })

    // A read of the rows of the shared reports fails from 254,000 objects
    test('the new owner has shares on 32 large reports of the leaver', async () => {
        const leaver = await org.signIn('member')
        const heir = await org.signIn('member')
        const report = await org.report(leaver, { spec: OBJECTS })
        await org.share(report, { user: heir.id })
        copyReport(directory, 32, report)
        expect(await org.remove(leaver, boss, heir)).toMatchObject(counted(0, 32, 0))
    })
})

const MIB = 1024 * 1024

// Both bounds count the bytes of the definitions, from the field that the hook of a save writes
describe('a user whose reports are too many or too large in all', () => {
    /** The most bytes that go with no new owner, in 24 reports: `24 / 3_000 + bytes / (3 * MIB)` is 1. */
    const WITH_NO_OWNER = (23 * MIB) / 8 + 105_906
    const WITH_OWNER = 20 * MIB
    let org: Awaited<ReturnType<typeof start>>
    let boss: SignedInClient
    let admin: SignedInClient
    let heir: SignedInClient
    let directory: string

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-reports-'))
        org = await start(directory)
        boss = await org.signIn('owner')
        admin = await org.signIn('admin')
        heir = await org.signIn('member')
        org.probeAs(boss)
    })

    afterAll(async () => {
        await org?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    const owners = () =>
        databaseIn(directory, database =>
            database.prepare('SELECT id, owner, spec_size FROM core_reports ORDER BY id').all()
        )

    /** `count` reports of `owner`, each with a share of `boss`. */
    async function fill(owner: SignedInClient, count: number, values: Row) {
        const first = await org.report(owner, values)
        await org.share(first, { user: boss.id })
        copyReport(directory, count, first)
    }

    /** Reports of `owner` with `bytes` of definitions in all, as the owner writes them. */
    async function reportsOf(owner: SignedInClient, bytes: number, { published = false } = {}) {
        // The most of one definition
        const most = MIB / 8
        const empty = { source: 'widgets.orders', text: '' }
        const ids: string[] = []
        for (let left = bytes; left > 0; left -= most) {
            const length = Math.min(left, most) - JSON.stringify(empty).length
            const spec = { ...empty, text: 'x'.repeat(length) }
            const row = { id: newId(), owner: owner.id, title: 'r', spec, published }
            ids.push((await insert(owner, REPORTS, row)).id)
        }
        return ids
    }

    const OTHER = 'The published reports of this user are too many or too large to move at once. '
    const ALL = 'The reports of this user are too large to move at once. '
    const OWN = 'Your published reports are too many or too large to move at once. '
    const TAKES = `${OTHER}Choose a person who takes them.`
    const DELETES = `${ALL}Delete published reports of this user, then remove the user with no new owner.`
    const KEEPS = `${ALL}Remove the user with no new owner. The drafts that are not shared are then deleted.`

    const refused = (message: string) => ({
        status: 409,
        body: {
            error: {
                code: 'offboard_refused',
                detail: { package: 'core', reason: 'too_many_reports', message },
            },
        },
    })

    /** The dry run and the delete refuse with the same text, and nothing changes. */
    async function isRefused(message: string, leaver: SignedInClient, to?: SignedInClient) {
        const before = owners()
        for (const isDryRun of [true, false]) {
            const answer = await org.remove(leaver, boss, to, isDryRun)
            expect(answer).toMatchObject(refused(message))
        }
        expect(owners()).toEqual(before)
    }

    // 1,050 bytes. `move-bound.test.ts` has the most that goes: so many moves can take too long on a busy machine
    const MIDDLE = { ...SPEC, rows: Array.from({ length: 338 }, () => ({})) }
    test.each([
        ['many small reports', 2_925, SPEC],
        ['half of the reports with half of the bytes', 1_499, MIDDLE],
    ])('%s are too many by one', async (_name, count, spec) => {
        const leaver = await org.signIn('admin')
        await fill(leaver, count, { spec, published: true })
        await isRefused(TAKES, leaver)
        // The bound refused it, and not the time: see the next test
        expect(linesOf(directory, 'did not move in time', `:${count}}`)).toEqual([])
    })

    test('a refusal because of the time gives a line in the log', async () => {
        const leaver = await org.signIn('admin')
        await fill(leaver, 3, { published: true })
        const args = { user: { id: leaver.id }, to: null, actor: { id: boss.id }, self: false }
        const text = 'the reports did not move in time'
        const lines = () => linesOf(directory, 'reports.offboard', text)
        const before = lines().length
        await expect(org.probe({ op: 'offboard', args, endsAtMove: true })).rejects.toMatchObject({
            reason: 'too_much_work',
        })
        const [line, ...others] = lines().slice(before)
        expect(others).toEqual([])
        expect(line).toMatch(/moved\D+1\b/)
        expect(line).toMatch(/reports\D+3\b/)
        const ids = owners().flatMap(({ id, owner }) => (owner === leaver.id ? [String(id)] : []))
        expect(ids).toHaveLength(3)
        for (const id of [leaver.id, ...ids]) expect(line).not.toContain(id)
    })

    test('an owner and a superuser read that the person who manages the server can remove the account', async () => {
        const text = `${OWN}Ask the person who manages the server to remove your account.`
        const owner = await org.signIn('owner')
        await fill(owner, 2_925, { published: true })
        expect(await org.remove(owner, undefined, undefined, true)).toMatchObject(refused(text))
        // The text is true: another owner cannot do it
        expect(await org.remove(owner, boss, heir, true)).toMatchObject({ status: 403 })

        const manager = await org.signIn('admin')
        // Ferrobase keeps the last superuser, so there are two
        const other = await org.signIn('admin')
        databaseIn(directory, database =>
            database
                .prepare('UPDATE users SET superuser = 1 WHERE id IN (?, ?)')
                .run(manager.id, other.id)
        )
        await fill(manager, 2_925, { published: true })
        expect(await org.remove(manager, undefined, undefined, true)).toMatchObject(refused(text))
    })

    test('few large reports go with no new owner, and with one byte more they do not', async () => {
        const leaver = await org.signIn('admin')
        const ids = await reportsOf(leaver, WITH_NO_OWNER, { published: true })
        expect(await org.remove(leaver, boss, undefined, true)).toMatchObject(counted(24, 0, 0))
        await remove(boss, REPORTS, String(ids.at(-1)))
        const [last] = await reportsOf(leaver, 105_907, { published: true })
        await isRefused(TAKES, leaver)
        // The way that the text names
        expect(await org.remove(leaver, boss, heir, true)).toMatchObject({ status: 200 })
        expect(await org.remove(leaver)).toMatchObject(
            refused(`${OWN}Ask an owner to remove your account.`)
        )
        await remove(boss, REPORTS, String(last))
        expect(await org.remove(leaver, boss)).toMatchObject(counted(23, 0, 0))
    })

    test('a shipped report counts, and a draft does not', async () => {
        const leaver = await org.signIn('admin')
        await reportsOf(leaver, WITH_NO_OWNER, { published: true })
        await reportsOf(leaver, MIB)
        expect(await org.remove(leaver, boss, undefined, true)).toMatchObject(counted(24, 0, 0, 8))
        await org.report(leaver, { shipped_key: `widgets.${newId()}` })
        await isRefused(TAKES, leaver)
    })

    test('20 MiB of drafts go to a new owner, and with 100 bytes more they do not', async () => {
        const leaver = await org.signIn('member')
        await reportsOf(leaver, WITH_OWNER)
        expect(await org.remove(leaver, boss, heir, true)).toMatchObject({
            status: 200,
            body: { reassigned: { 'core/reports.owner': 160 } },
        })
        await reportsOf(leaver, 100)
        await isRefused(KEEPS, leaver, heir)
        // The bound is the same for a guest
        await isRefused(KEEPS, leaver, await org.signIn('guest'))
        expect(await org.remove(leaver, boss)).toMatchObject(counted(0, 0, 0, 161))
    })

    // Nobody can delete a shipped report, and on a slow server its move can take too long. So a new owner must always work
    test('a new owner takes too many drafts when the leaver has one shipped report', async () => {
        const leaver = await org.signIn('member')
        await reportsOf(leaver, WITH_OWNER + 100)
        await isRefused(KEEPS, leaver, heir)
        await org.report(leaver, { shipped_key: 'widgets.one' })
        // The time ends after the move of the shipped report
        const args = { user: { id: leaver.id }, to: null, actor: { id: boss.id }, self: false }
        await expect(org.probe({ op: 'offboard', args, endsAtMove: true })).rejects.toMatchObject({
            reason: 'too_much_work',
        })
        expect(await org.remove(leaver, boss, heir)).toMatchObject({
            status: 200,
            body: { reassigned: { 'core/reports.owner': 162 } },
        })
    })

    test('a report with an old title over the limit goes with the delete', async () => {
        const text = 'x'.repeat(5_000)
        for (const to of [undefined, heir]) {
            const leaver = await org.signIn('admin')
            const id = await org.report(leaver, { published: true })
            databaseIn(directory, database =>
                database
                    .prepare('UPDATE core_reports SET title = ?, description = ? WHERE id = ?')
                    .run(text, text, id)
            )
            expect(await org.remove(leaver, boss, to)).toMatchObject({ status: 200 })
            expect(owners().find(row => row.id === id)?.owner).toBe((to ?? boss).id)
        }
    })

    test('with too large shipped reports, a new owner takes all, and the log has a warning', async () => {
        const leaver = await org.signIn('member')
        await reportsOf(leaver, WITH_OWNER)
        // Together about 5 MiB
        const spec = { source: 'widgets.orders', text: 'x'.repeat(125_000) }
        const shipped = 42
        await fill(leaver, shipped, { shipped_key: 'widgets.large', spec })
        await isRefused(TAKES, leaver)
        const size = WITH_OWNER + shipped * JSON.stringify(spec).length
        const text = 'large reports go to a new owner'
        const warnings = () => linesOf(directory, 'reports.offboard', text, String(size))
        expect(warnings()).toEqual([])

        expect(await org.remove(leaver, boss, heir)).toMatchObject({
            status: 200,
            body: { reassigned: { 'core/reports.owner': 160 + shipped } },
        })

        const [warning = ''] = warnings()
        expect(warning).not.toBe('')
        expect(warning).not.toContain(leaver.id)
        // Before the first write: a server that ends in the delete has the warning in its log
        const isUnchanged = `${leaver.id} still has ${160 + shipped} reports`
        // The refused deletes gave this line too
        const still = linesOf(directory, isUnchanged).at(-1) ?? ''
        expect(still).not.toBe('')
        const lines = logOf(directory).split('\n')
        expect(lines.indexOf(warning)).toBeLessThan(lines.indexOf(still))
    })

    // Neither choice of the dialog works at first
    test.each([
        ['an owner', () => boss],
        ['an admin', () => admin],
    ])('%s deletes published reports, and the removal works', async (_name, by) => {
        // An admin cannot delete an admin. A member cannot publish, so an admin with an editor share does it
        const leaver = await org.signIn('member')
        await reportsOf(leaver, WITH_OWNER)
        const published = await reportsOf(leaver, 5 * MIB)
        await Promise.all(
            published.map(async report => {
                const share = { id: newId(), report, user: admin.id, role: 'editor' }
                await insert(leaver, SHARES, share)
                await update(admin, REPORTS, report, { published: true })
                await remove(leaver, SHARES, share.id)
            })
        )
        await isRefused(DELETES, leaver, heir)
        await isRefused(`${OTHER}Delete some of them, then try again.`, leaver)
        expect(await org.remove(leaver)).toMatchObject(
            refused(`${OWN}Delete some of them, then try again.`)
        )
        await Promise.all(published.slice(0, 17).map(id => remove(by(), REPORTS, id)))
        // Still over the bound for a new owner, and the text now names the way that is open
        await isRefused(KEEPS, leaver, heir)
        expect(await org.remove(leaver, by())).toMatchObject(counted(23, 0, 0, 160))
        const moved = owners().filter(({ id }) => published.includes(String(id)))
        expect(new Set(moved.map(({ owner }) => owner))).toEqual(new Set([by().id]))
    })
})
