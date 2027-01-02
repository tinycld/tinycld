// A guest with access to a package reads the reports that the package ships, and no other report. One table: each person,
// each way to a report, each kind of report.
import { newId, type Row } from '@ferrobase/client'
import schema from '@tinycld/core/schema'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { slowRuleOf } from '@tinycld/core/server/reports/slow-rule'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { post, REPORTS, type RouteWorld, startRouteWorld } from './testing/route-world'

const spec = (source: string) => ({
    version: 4,
    source,
    params: [
        {
            id: 'team',
            type: 'choice',
            label: 'Team',
            optionsFrom: {
                source: 'widgets.teams',
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
            },
        },
    ],
    columns: [{ id: 'title', path: [{ field: 'title' }] }],
    sort: [{ col: 'title' }],
})

// A second package with a shipped report
const GADGETS = `
provideShippedReport({
    key: 'gadgets.all', title: 'Gadgets', revision: 1, spec: ${JSON.stringify(spec('gadgets.orders'))},
})
// The key of a package that the guest opens, and the source of one that the guest does not
provideShippedReport({
    key: 'widgets.cross', title: 'Cross', revision: 1, spec: ${JSON.stringify(spec('gadgets.orders'))},
})
// A report that the package gives to nobody. A manager publishes it in the test
provideShippedReport({
    key: 'widgets.hidden', title: 'Hidden', revision: 1, unpublished: true,
    spec: ${JSON.stringify(spec('widgets.orders'))},
})
`

const GUESTS = ['full', 'readonly', 'none', 'noRow'] as const
const STAFF = ['member', 'admin'] as const
const PERSONS = [...GUESTS, ...STAFF, 'signedOut'] as const
type Person = (typeof PERSONS)[number]

const REPORT_KINDS = [
    'ofP',
    'ofQ',
    'published',
    'sharedWithOther',
    'sharedWithGuest',
    'openedByManager',
] as const
type Kind = (typeof REPORT_KINDS)[number]

const EVERY_GUEST_KIND: readonly Kind[] = ['sharedWithGuest']
const READS: Record<Person, readonly Kind[]> = {
    full: ['ofP', ...EVERY_GUEST_KIND],
    readonly: ['ofP', ...EVERY_GUEST_KIND],
    none: EVERY_GUEST_KIND,
    noRow: EVERY_GUEST_KIND,
    member: ['ofP', 'ofQ', 'published', 'openedByManager'],
    admin: ['ofP', 'ofQ', 'published', 'openedByManager'],
    signedOut: [],
}

let world: RouteWorld
const people = {} as Record<Exclude<Person, 'signedOut'>, SignedInClient>
const ids = {} as Record<Kind | 'cross', string>

const who = (person: Person) =>
    person === 'signedOut' ? { fetch: world.server.fetch } : people[person]

const setLevel = (user: SignedInClient, pkg: string, access: string) =>
    insert(world.owner, 'core/org_pkg_access', { id: newId(), user: user.id, pkg, access })

const levelRow = async (user: SignedInClient) => {
    const found = await rows(world.owner, 'core/org_pkg_access')
    const row = found.find(({ user: id, pkg }) => id === user.id && pkg === 'widgets')
    if (!row) throw new Error('no level')
    return String(row.id)
}

const idsOf = async (client: SignedInClient) =>
    (await rows(client, REPORTS)).map(row => String(row.id))

const stored = async (id: string) => {
    const found = await world.probe({ op: 'find', collection: REPORTS, where: { id: { _eq: id } } })
    const [row] = found.rows as Row[]
    return row
}

beforeAll(async () => {
    world = await startRouteWorld({}, GADGETS)
    const { clients, owner, admin, member, guest, addReport } = world
    const more = () => clients.signIn('guest')
    const [readonly, none, noRow] = await Promise.all([more(), more(), more()])
    Object.assign(people, { full: guest, readonly, none, noRow, member, admin })
    await setLevel(guest, 'widgets', 'full')
    await setLevel(readonly, 'widgets', 'readonly')
    await setLevel(none, 'widgets', 'none')

    // The first call of a route starts the work that ships the reports
    await owner.fetch('/api/core/reports/sources')
    // `shipped` throws until the job has made the report
    const shippedId = (key: string) => vi.waitFor(() => world.shipped(key), WAIT)
    ids.ofP = (await shippedId('widgets.of_team')).id
    ids.ofQ = (await shippedId('gadgets.all')).id
    ids.cross = (await shippedId('widgets.cross')).id

    const definition = spec('widgets.orders')
    ids.published = await addReport(member, definition, { published: true })
    ids.sharedWithOther = await addReport(await clients.signIn('member'), definition)
    ids.sharedWithGuest = await addReport(world.owner, definition)
    ids.openedByManager = (await shippedId('widgets.hidden')).id
    await world.probe({
        op: 'update',
        collection: REPORTS,
        id: ids.openedByManager,
        values: { published: true },
    })
    const share = (report: string, user: string) =>
        world.probe({
            op: 'create',
            collection: 'core/report_shares',
            values: { report, user, role: 'viewer' },
        })
    await share(ids.sharedWithOther, owner.id)
    for (const person of GUESTS) await share(ids.sharedWithGuest, people[person].id)
})

const WAIT = { timeout: 20_000 }

afterAll(async () => {
    await world?.stop()
})

// The address of one package for each report: the route reads the report first, so a report of another package that the
// person reads gets `wrong_package`, and one that the person does not read gets `no_access`
const WAYS = {
    run: (person: Person, kind: Kind) =>
        post(who(person), 'widgets/reports/run', { reportId: ids[kind] }),
    options: (person: Person, kind: Kind) =>
        post(who(person), 'widgets/reports/param-options', {
            reportId: ids[kind],
            param: 'team',
            today: '2026-12-25',
        }),
    export: (person: Person, kind: Kind) =>
        post(who(person), 'widgets/reports/export', {
            reportId: ids[kind],
            format: 'csv',
            options: { today: '2026-12-25' },
            hour12: false,
        }),
}

describe.each(PERSONS)('the person %s', person => {
    const expected = (kind: Kind) => READS[person].includes(kind)

    test('has in the live list only the reports of the table', async () => {
        if (person === 'signedOut') return
        const listed = await idsOf(people[person])
        expect(REPORT_KINDS.filter(kind => listed.includes(ids[kind]))).toEqual(
            REPORT_KINDS.filter(expected)
        )
    })

    test('has in the catalog the sources of the packages that are open', async () => {
        const answer = await who(person).fetch('/api/core/reports/sources')
        if (person === 'signedOut') return expect(answer.status).toBe(401)
        const { sources } = (await answer.json()) as { sources: { key: string }[] }
        const keys = sources.map(({ key }) => key)
        const opensWidgets = ['full', 'readonly', 'member', 'admin'].includes(person)
        expect(keys.includes('widgets.orders')).toBe(opensWidgets)
        expect(keys.includes('gadgets.orders')).toBe(person === 'member' || person === 'admin')
    })

    test.each(Object.keys(WAYS) as (keyof typeof WAYS)[])('%s', async way => {
        const answers: Record<string, number> = {}
        const wanted: Record<string, number> = {}
        const read = (kind: Kind) => (kind === 'ofQ' ? 400 : 200)
        for (const kind of REPORT_KINDS) {
            const refused = person === 'signedOut' ? 401 : 403
            answers[kind] = (await WAYS[way](person, kind)).status
            wanted[kind] = expected(kind) ? read(kind) : refused
        }
        expect(answers).toEqual(wanted)
    })
})

describe('a guest writes no shipped report', () => {
    test('no change, no delete, no publish and no share', async () => {
        const guest = people.full
        const set = (values: Row) => update(guest, REPORTS, ids.ofP, values)
        await expect(set({ title: 'Mine now' })).rejects.toMatchObject(denied)
        await expect(set({ published: false })).rejects.toMatchObject(denied)
        await expect(remove(guest, REPORTS, ids.ofP)).rejects.toMatchObject(denied)
        const share = { id: newId(), report: ids.ofP, user: people.noRow.id, role: 'viewer' }
        await expect(insert(guest, 'core/report_shares', share)).rejects.toMatchObject(denied)
    })

    test('the sources of the report do not open the report of another package', async () => {
        await expect(update(people.full, REPORTS, ids.ofQ, { title: 'x' })).rejects.toMatchObject(
            unseen
        )
    })
})

describe('the mark of a report that a guest reads is a field of the server', () => {
    const forged = (owner: SignedInClient, values: Row) => ({
        id: newId(),
        owner: owner.id,
        title: 'Forged',
        spec: spec('widgets.orders'),
        updated: Date.now(),
        ...values,
    })

    test.each<Row>([
        { guest_package: 'widgets' },
        { shipped_key: 'widgets.of_team' },
        { shipped_revision: 9 },
    ])('no person creates a report with %o', async values => {
        for (const client of [world.admin, people.full]) {
            const row = forged(client, values)
            await expect(insert(client, REPORTS, row)).rejects.toMatchObject(denied)
        }
    })

    test('no person sets it on a report', async () => {
        const row = forged(world.admin, { published: true })
        await insert(world.admin, REPORTS, row)
        await expect(
            update(world.admin, REPORTS, row.id, { guest_package: 'widgets' })
        ).rejects.toMatchObject(denied)
        expect(await idsOf(people.full)).not.toContain(row.id)
    })

    test('a shipped key that no package gives opens nothing', async () => {
        const id = await world.addReport(world.owner, spec('widgets.orders'), {
            published: true,
            shipped_key: 'widgets.gone',
        })
        expect(await idsOf(people.full)).not.toContain(id)
    })

    test('a change by a person takes the report from the guest until it is as shipped', async () => {
        const { title } = (await stored(ids.ofP)) as { title: string }
        const rename = (to: string) => update(world.admin, REPORTS, ids.ofP, { title: to })
        await rename('Changed by a person')
        expect(await idsOf(people.full)).not.toContain(ids.ofP)
        expect((await WAYS.run('full', 'ofP')).status).toBe(403)
        expect(await idsOf(world.member)).toContain(ids.ofP)
        await rename(title)
        expect(await idsOf(people.full)).toContain(ids.ofP)
    })

    test('a changed definition takes the report from the guest', async () => {
        const original = (await stored(ids.ofP))?.spec as Row
        const set = (value: Row) => update(world.admin, REPORTS, ids.ofP, { spec: value })
        await set({ ...original, sort: [] })
        expect(await idsOf(people.full)).not.toContain(ids.ofP)
        await set(original)
        expect(await idsOf(people.full)).toContain(ids.ofP)
    })

    test('an unpublished shipped report is not for a guest', async () => {
        // By server code: an admin with no share does not see an unpublished report, and its owner is a seeded user
        const publish = (published: boolean) =>
            world.probe({ op: 'update', collection: REPORTS, id: ids.ofP, values: { published } })
        await publish(false)
        expect(await idsOf(people.full)).not.toContain(ids.ofP)
        await publish(true)
        expect(await idsOf(people.full)).toContain(ids.ofP)
    })
})

test('the read rule costs no subquery for each row', () => {
    expect(slowRuleOf(schema, 'reports')).toBeNull()
})

test('a guest gets no report of another package that has the key of an open one', async () => {
    expect(await stored(ids.cross)).toMatchObject({ published: true })
    expect(await idsOf(people.full)).not.toContain(ids.cross)
})

test('an open live list of a member who becomes a guest keeps the shipped report only', async () => {
    const user = await world.clients.signIn('member')
    await setLevel(user, 'widgets', 'full')
    const seen = new Set<string>()
    const open = () =>
        user.connection.subscribe(
            REPORTS,
            { where: null },
            {
                onSnapshot(found) {
                    seen.clear()
                    for (const row of found) seen.add(String(row.id))
                },
                onDelta(changed, deletes) {
                    for (const row of changed) seen.add(String(row.id))
                    for (const id of deletes) seen.delete(id)
                },
                onInsert: row => void seen.add(String(row.id)),
                onUpdate: row => void seen.add(String(row.id)),
                onDelete: id => void seen.delete(id),
                onError(error) {
                    throw error
                },
            }
        )
    const shown = () => [ids.ofP, ids.published].map(id => seen.has(id))
    const end = open()
    await expect.poll(shown, WAIT).toEqual([true, true])
    const answer = await world.owner.fetch(`/api/auth/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'guest' }),
    })
    expect(answer.status).toBe(200)
    // The server closes the socket, and the client connects again
    await expect.poll(shown, WAIT).toEqual([true, false])
    end()
})

test('an open live list loses the report when the level becomes none', async () => {
    const seen = new Set<string>()
    const end = people.full.connection.subscribe(
        REPORTS,
        { where: null },
        {
            onSnapshot(found) {
                seen.clear()
                for (const row of found) seen.add(String(row.id))
            },
            onDelta(changed, deletes) {
                for (const row of changed) seen.add(String(row.id))
                for (const id of deletes) seen.delete(id)
            },
            onInsert: row => void seen.add(String(row.id)),
            onUpdate: row => void seen.add(String(row.id)),
            onDelete: id => void seen.delete(id),
            onError(error) {
                throw error
            },
        }
    )
    await expect.poll(() => seen.has(ids.ofP), WAIT).toBe(true)
    const row = await levelRow(people.full)
    await update(world.owner, 'core/org_pkg_access', row, { access: 'none' })
    await expect.poll(() => seen.has(ids.ofP), WAIT).toBe(false)
    await update(world.owner, 'core/org_pkg_access', row, { access: 'full' })
    await expect.poll(() => seen.has(ids.ofP), WAIT).toBe(true)
    end()
})
