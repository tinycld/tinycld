import { type Connection, newId, type Row } from '@ferrobase/client'
import {
    type Client,
    denied,
    insert,
    type Role,
    remove,
    rows,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    connectAs,
    startCoreServer,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

const ROLES: Role[] = ['owner', 'admin', 'member', 'guest']

let server: TestServer
let clients: ReturnType<typeof testClients>
const seededConnections: Connection[] = []

/** A new user of each role, and `other`, a second member. */
let as: Record<Role | 'other', Client>
/** The users of the seed, who own the seeded rows. */
let seeded: Record<'owner' | 'member' | 'guest', Client>

async function seededUser(email: string): Promise<Client> {
    const user = await server.signInAs(email)
    const connection = await connectAs(server, user)
    seededConnections.push(connection)
    return { id: user.id, connection }
}

beforeAll(async () => {
    server = await startCoreServer('test-automation')
    clients = testClients(server)
    as = {
        owner: await clients.signIn('owner'),
        admin: await clients.signIn('admin'),
        member: await clients.signIn('member'),
        guest: await clients.signIn('guest'),
        other: await clients.signIn('member'),
    }
    seeded = {
        owner: await seededUser('user@tinycld.org'),
        member: await seededUser('collaborator@tinycld.org'),
        guest: await seededUser('guest-automation@tinycld.org'),
    }
})

afterAll(async () => {
    clients?.close()
    for (const connection of seededConnections) connection.close()
    await server?.stop()
})

const ids = async (client: Client, address: string) =>
    (await rows(client, address)).map(row => row.id)

const rowOf = async (client: Client, address: string, id: string) =>
    (await rows(client, address)).find(row => row.id === id)

/** True when the server takes the write. A refusal by a rule is false, and another error is an error. */
async function allowed(write: Promise<unknown>) {
    try {
        await write
        return true
    } catch (error) {
        expect(error).toMatchObject(denied)
        return false
    }
}

const personalRule = (owner: string) => ({
    id: newId(),
    name: 'r',
    scope: 'personal',
    owner,
    trigger_ref: 'core:manual',
    trigger_config: {},
    conditions: { match: 'all', groups: [] },
    actions: [{ uid: 'a', ref: 'core:notify', params: { title: 't' } }],
})
const orgRule = (owner: string) => ({ ...personalRule(owner), scope: 'org' })

async function make(client: Client, address: string, row: Row & { id: string }) {
    await insert(client, address, row)
    return row.id
}

/** The write that no client may make, for a row that this client can read. */
async function refusesEveryWrite(client: Client, address: string, row: Row, set: Row) {
    const [found] = await rows(client, address)
    await expect(insert(client, address, row)).rejects.toMatchObject(denied)
    if (found === undefined) return
    await expect(update(client, address, String(found.id), set)).rejects.toMatchObject(denied)
    await expect(remove(client, address, String(found.id))).rejects.toMatchObject(denied)
}

describe('rules', () => {
    // [role, personal of mine, personal of another, org]
    test.each([
        ['owner', true, false, true],
        ['admin', true, false, true],
        ['member', true, false, false],
        ['guest', false, false, false],
    ] as const)('%s creates rules', async (role, mine, foreign, organization) => {
        const me = as[role]
        const create = (row: Row & { id: string }) => allowed(insert(me, 'core/rules', row))
        expect(await create(personalRule(me.id))).toBe(mine)
        expect(await create(personalRule(as.other.id))).toBe(foreign)
        expect(await create(orgRule(me.id))).toBe(organization)
        // A rule acts with the rights of its owner
        expect(await create(orgRule(as.other.id))).toBe(false)
    })

    test('a rule has a name and a trigger', async () => {
        const empties: Row[] = [{ name: '' }, { trigger_ref: '' }]
        for (const empty of empties) {
            const row = { ...personalRule(as.member.id), ...empty }
            await expect(insert(as.member, 'core/rules', row)).rejects.toMatchObject(denied)
            const id = await make(as.member, 'core/rules', personalRule(as.member.id))
            await expect(update(as.member, 'core/rules', id, empty)).rejects.toMatchObject(denied)
        }
    })

    test('a member cannot give a personal rule away or make it an organization rule', async () => {
        const id = await make(as.member, 'core/rules', personalRule(as.member.id))
        const changes: Row[] = [{ scope: 'org' }, { owner: as.other.id }]
        for (const set of changes) {
            await expect(update(as.member, 'core/rules', id, set)).rejects.toMatchObject(denied)
        }
        expect(await rowOf(as.member, 'core/rules', id)).toMatchObject({
            scope: 'personal',
            owner: as.member.id,
        })
    })

    test('only its owner reads, changes and deletes a personal rule', async () => {
        const id = await make(as.member, 'core/rules', personalRule(as.member.id))
        for (const client of [as.owner, as.admin, as.other, as.guest]) {
            expect(await ids(client, 'core/rules')).not.toContain(id)
            await expect(update(client, 'core/rules', id, { name: 'x' })).rejects.toMatchObject(
                unseen
            )
            await expect(remove(client, 'core/rules', id)).rejects.toMatchObject(unseen)
        }
        await update(as.member, 'core/rules', id, { name: 'renamed', enabled: false })
        await remove(as.member, 'core/rules', id)
        expect(await ids(as.member, 'core/rules')).not.toContain(id)
    })

    test('a member reads an organization rule, and cannot change or delete it', async () => {
        const id = await make(as.owner, 'core/rules', orgRule(as.owner.id))
        expect(await ids(as.member, 'core/rules')).toContain(id)
        const changes: Row[] = [{ name: 'x' }, { scope: 'personal' }, { owner: as.member.id }]
        for (const set of changes) {
            await expect(update(as.member, 'core/rules', id, set)).rejects.toMatchObject(denied)
        }
        await expect(remove(as.member, 'core/rules', id)).rejects.toMatchObject(denied)
    })

    test('only a person who can change a rule reads its conditions and actions', async () => {
        // The path of the address is often the only key of the other server
        const params = { url: 'https://example.com/hook/token-of-the-address' }
        const actions = [{ uid: 'a', ref: 'core:post-webhook', params }]
        const isPerson = { field: 'email', op: 'equals', value: 'person@example.com' }
        const conditions = { match: 'all', groups: [{ match: 'all', conditions: [isPerson] }] }
        const trigger = { trigger_ref: 'core:user-added' }
        const shared = await make(as.owner, 'core/rules', {
            ...orgRule(as.owner.id),
            ...trigger,
            conditions,
            actions,
        })
        const own = { ...personalRule(as.member.id), actions }
        const mine = await make(as.member, 'core/rules', own)
        const seen = await rowOf(as.member, 'core/rules', shared)
        expect(seen).toMatchObject({ name: 'r', ...trigger })
        expect(seen).not.toHaveProperty('conditions')
        expect(seen).not.toHaveProperty('actions')
        expect(JSON.stringify(seen)).not.toContain('example.com')
        expect(JSON.stringify(await rows(as.guest, 'core/rules'))).not.toContain('example.com')
        for (const client of [as.owner, as.admin]) {
            const read = await rowOf(client, 'core/rules', shared)
            expect(read).toMatchObject({ conditions, actions })
        }
        const { conditions: ownConditions } = own
        expect(await rowOf(as.member, 'core/rules', mine)).toMatchObject({
            conditions: ownConditions,
            actions,
        })
    })

    test('an owner and an admin change and delete an organization rule of another user', async () => {
        const id = await make(as.owner, 'core/rules', orgRule(as.owner.id))
        await update(as.admin, 'core/rules', id, { name: 'by the admin' })
        expect(await rowOf(as.member, 'core/rules', id)).toMatchObject({
            name: 'by the admin',
            owner: as.owner.id,
        })
        // It would be a personal rule of another user
        await expect(
            update(as.admin, 'core/rules', id, { scope: 'personal' })
        ).rejects.toMatchObject(denied)
        await remove(as.admin, 'core/rules', id)
        expect(await ids(as.owner, 'core/rules')).not.toContain(id)
    })

    // The read rule of a run looks at the scope of now, so a change would give old runs to other readers
    test.each(['owner', 'admin'] as const)('%s cannot change the scope of a rule', async role => {
        const me = as[role]
        const fixed = { code: 'rejected', reason: 'rule_scope_fixed', field: 'scope' }
        const mine = await make(me, 'core/rules', personalRule(me.id))
        await expect(update(me, 'core/rules', mine, { scope: 'org' })).rejects.toMatchObject(fixed)
        const own = await make(me, 'core/rules', orgRule(me.id))
        await expect(update(me, 'core/rules', own, { scope: 'personal' })).rejects.toMatchObject(
            fixed
        )
        const other = role === 'owner' ? as.admin : as.owner
        const foreign = await make(other, 'core/rules', orgRule(other.id))
        await expect(
            update(me, 'core/rules', foreign, { scope: 'personal', owner: me.id })
        ).rejects.toMatchObject(fixed)
        expect(await rowOf(as.member, 'core/rules', foreign)).toMatchObject({
            scope: 'org',
            owner: other.id,
        })
    })

    test('a guest reads no rule, also not an own one', async () => {
        // The seed gave the guest a personal rule, and the organization has one
        expect(await ids(seeded.owner, 'core/rules')).not.toEqual([])
        for (const client of [as.guest, seeded.guest]) {
            expect(await ids(client, 'core/rules')).toEqual([])
        }
    })
})

describe('rule_runs', () => {
    const rulesOfRuns = async (client: Client) => {
        const rules = await rows(client, 'core/rules')
        const runs = await rows(client, 'core/rule_runs')
        return runs.map(run => rules.find(rule => rule.id === run.rule)?.name).sort()
    }
    // One belongs to a member, as after an admin becomes a member: the owner of an organization rule reads no run
    const organizationRuns = [
        'Seeded organization rule of a member',
        'Seeded rule of the organization',
    ]

    test('a user reads the runs of own personal rules, a manager also those of organization rules', async () => {
        // A member sees the organization rule, and not its runs
        expect(await rulesOfRuns(seeded.member)).toEqual(['Seeded rule of a member'])
        expect(await rulesOfRuns(seeded.owner)).toEqual(organizationRuns)
        expect(await rulesOfRuns(as.admin)).toEqual(organizationRuns)
        expect(await ids(as.other, 'core/rule_runs')).toEqual([])
        expect(await ids(as.guest, 'core/rule_runs')).toEqual([])
        expect(await ids(seeded.guest, 'core/rule_runs')).toEqual([])
    })

    test('no client writes a run', async () => {
        const [run] = await rows(seeded.member, 'core/rule_runs')
        for (const client of [seeded.member, as.owner, as.admin]) {
            await refusesEveryWrite(
                client,
                'core/rule_runs',
                { id: newId(), rule: String(run?.rule), fired_at: Date.now() },
                { matched: false }
            )
        }
    })

    // The database refuses a run with no rule, so a delete that passes took the run with it
    test('the delete of a rule deletes its runs', async () => {
        const rule = (await rows(seeded.owner, 'core/rules')).find(
            row => row.name === 'Seeded organization rule of a member'
        )
        const runsOfRule = async () =>
            (await rows(seeded.owner, 'core/rule_runs')).filter(run => run.rule === rule?.id)
        expect(await runsOfRule()).toHaveLength(1)
        await remove(seeded.owner, 'core/rules', String(rule?.id))
        expect(await runsOfRule()).toEqual([])
    })
})

describe.each([
    ['core/rule_secrets', { rule: 'r', action_uid: 'a', value: 'v' }],
    ['core/webhook_deliveries', { source: 's', delivery_id: 'd', received_at: 0 }],
])('%s', (address, values) => {
    test('no client reads or writes it', async () => {
        for (const client of [...ROLES.map(role => as[role]), seeded.owner, seeded.member]) {
            // The seed has a row, so an empty answer is a refusal
            expect(await ids(client, address)).toEqual([])
            await expect(insert(client, address, { id: newId(), ...values })).rejects.toMatchObject(
                denied
            )
        }
    })
})

const newLabel = async (client: Client, user: string | null) => {
    const id = newId()
    const row = {
        id,
        name: `label ${id}`,
        color: 'red',
        scope: user === null ? 'shared' : 'personal',
    }
    return make(client, 'core/labels', user === null ? row : { ...row, user })
}

let app = 'widgets'

/** A row of `classifier_labels` with no `user`: the organization has it. */
const option = (label: string, values: Row = {}) => {
    const id = newId()
    return { id, app, name: id, label, assign_when: 'It is an order.', ...values }
}

describe('classifier_labels', () => {
    const address = 'core/classifier_labels'

    // Each test has its own app: an app takes only a few labels
    beforeEach(() => {
        app = `app-${newId()}`
    })

    // [role, org, mine, foreign]
    test.each([
        ['owner', true, true, false],
        ['admin', true, true, false],
        ['member', false, true, false],
        ['guest', false, false, false],
    ] as const)('%s creates rows', async (role, organization, mine, foreign) => {
        const me = as[role]
        const label = await newLabel(as.owner, null)
        const create = (values: Row) => allowed(insert(me, address, option(label, values)))
        expect(await create({})).toBe(organization)
        expect(await create({ user: me.id })).toBe(mine)
        expect(await create({ user: as.other.id })).toBe(foreign)
    })

    test('a personal row names a shared or an own label, an organization row a shared one', async () => {
        const ofMember = await newLabel(as.member, as.member.id)
        const ofOther = await newLabel(as.other, as.other.id)
        const ofAdmin = await newLabel(as.admin, as.admin.id)
        const own = option(ofMember, { user: as.member.id })
        await insert(as.member, address, own)
        const foreign = option(ofOther, { user: as.member.id })
        await expect(insert(as.member, address, foreign)).rejects.toMatchObject(denied)
        await expect(update(as.member, address, own.id, { label: ofOther })).rejects.toMatchObject(
            denied
        )
        await expect(insert(as.admin, address, option(ofAdmin))).rejects.toMatchObject(denied)
        const org = option(await newLabel(as.admin, null))
        await insert(as.admin, address, org)
        await expect(update(as.admin, address, org.id, { label: ofAdmin })).rejects.toMatchObject(
            denied
        )
    })

    test('a row has an app, a name and a condition', async () => {
        const label = await newLabel(as.owner, null)
        const empties: Row[] = [{ app: '' }, { name: '' }, { assign_when: '' }]
        for (const empty of empties) {
            await expect(insert(as.owner, address, option(label, empty))).rejects.toMatchObject(
                denied
            )
        }
    })

    test.each([
        ['name', 60],
        ['assign_when', 2000],
    ])('a %s has at most %i characters', async (field, max) => {
        const tooLong = { code: 'rejected', reason: `${field}_too_long`, field }
        const label = await newLabel(as.owner, null)
        const row = option(label, { [field]: 'x'.repeat(max), app: `limit-${field}` })
        await insert(as.owner, address, row)
        const values = { [field]: 'y'.repeat(max + 1) }
        await expect(update(as.owner, address, row.id, values)).rejects.toMatchObject(tooLong)
        const second = option(await newLabel(as.owner, null), values)
        await expect(insert(as.owner, address, second)).rejects.toMatchObject(tooLong)
    })

    test('a user reads the organization rows and the own rows, and a guest none', async () => {
        const label = await newLabel(as.owner, null)
        const org = await make(as.owner, address, option(label))
        const mine = await make(as.member, address, option(label, { user: as.member.id }))
        expect(await ids(as.member, address)).toEqual(expect.arrayContaining([org, mine]))
        for (const client of [as.owner, as.admin, as.other]) {
            expect(await ids(client, address)).toContain(org)
            expect(await ids(client, address)).not.toContain(mine)
        }
        expect(await ids(as.guest, address)).toEqual([])
        expect(await ids(seeded.guest, address)).toEqual([])
    })

    test('a manager writes an organization row, and only its owner a personal row', async () => {
        const label = await newLabel(as.owner, null)
        const org = await make(as.owner, address, option(label))
        const mine = await make(as.member, address, option(label, { user: as.member.id }))
        const set = { assign_when: 'Changed.' }
        await expect(update(as.member, address, org, set)).rejects.toMatchObject(denied)
        await expect(remove(as.member, address, org)).rejects.toMatchObject(denied)
        for (const client of [as.owner, as.admin, as.other]) {
            await expect(update(client, address, mine, set)).rejects.toMatchObject(unseen)
            await expect(remove(client, address, mine)).rejects.toMatchObject(unseen)
        }
        await update(as.admin, address, org, set)
        await update(as.member, address, mine, set)
        await remove(as.admin, address, org)
        await remove(as.member, address, mine)
    })

    test('a row does not move between a user and the organization', async () => {
        const label = await newLabel(as.owner, null)
        const fixed = { code: 'rejected', reason: 'classifier_label_scope_fixed' }
        for (const me of [as.owner, as.admin]) {
            const label = await newLabel(as.owner, null)
            const org = await make(me, address, option(label))
            const mine = await make(me, address, option(label, { user: me.id }))
            await expect(update(me, address, org, { user: me.id })).rejects.toMatchObject(fixed)
            await expect(update(me, address, mine, { user: null })).rejects.toMatchObject(fixed)
            await expect(update(me, address, mine, { user: as.other.id })).rejects.toMatchObject(
                denied
            )
        }
        const org = await make(as.owner, address, option(await newLabel(as.owner, null)))
        const mine = await make(as.member, address, option(label, { user: as.member.id }))
        await expect(update(as.member, address, org, { user: as.member.id })).rejects.toMatchObject(
            denied
        )
        await expect(update(as.member, address, mine, { user: null })).rejects.toMatchObject(denied)
    })

    const duplicate = { code: 'rejected', reason: 'duplicate_label', field: 'name' }

    test('the organization has a label and a name one time in each app', async () => {
        const label = await newLabel(as.owner, null)
        const second = await newLabel(as.owner, null)
        const first = option(label)
        await insert(as.owner, address, first)
        for (const values of [option(label), option(second, { name: first.name })]) {
            await expect(insert(as.admin, address, values)).rejects.toMatchObject(duplicate)
        }
        const other = option(second)
        await insert(as.owner, address, other)
        const changes: Row[] = [{ label }, { name: first.name }]
        for (const set of changes) {
            await expect(update(as.owner, address, other.id, set)).rejects.toMatchObject(duplicate)
        }
        // A row is no duplicate of itself, and another app has its own list
        await update(as.owner, address, other.id, { name: other.name, position: 3 })
        await insert(as.owner, address, option(label, { app: 'gadgets', name: first.name }))
    })

    test('one write cannot make two equal rows', async () => {
        const label = await newLabel(as.owner, null)
        const write = as.owner.connection.write([
            { op: 'insert', collection: address, row: option(label) },
            { op: 'insert', collection: address, row: option(label) },
        ])
        await expect(write).rejects.toMatchObject(duplicate)
        const found = await rows(as.owner, address)
        expect(found.filter(row => row.label === label)).toEqual([])
    })

    test('of two writes at the same time, one makes the row', async () => {
        const label = await newLabel(as.owner, null)
        const results = await Promise.allSettled([
            insert(as.owner, address, option(label)),
            insert(as.admin, address, option(label)),
        ])
        expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
        expect(results.find(result => result.status === 'rejected')).toMatchObject({
            reason: duplicate,
        })
    })

    test('a user can use a label and a name of the organization or of another user', async () => {
        const label = await newLabel(as.owner, null)
        const first = option(label)
        await insert(as.owner, address, first)
        for (const client of [as.member, as.other]) {
            await insert(client, address, option(label, { name: first.name, user: client.id }))
        }
        await expect(
            insert(as.member, address, option(label, { user: as.member.id }))
        ).rejects.toMatchObject(duplicate)
    })

    test('the server sets the scope', async () => {
        const label = await newLabel(as.owner, null)
        const mine = await make(
            as.member,
            address,
            option(label, { user: as.member.id, scope: 'organization' })
        )
        const org = await make(as.owner, address, option(label, { scope: as.member.id }))
        await update(as.member, address, mine, { scope: 'organization' })
        expect(await rowOf(as.member, address, mine)).toMatchObject({ scope: as.member.id })
        expect(await rowOf(as.member, address, org)).toMatchObject({ scope: 'organization' })
    })

    test('a label that a row names cannot be deleted', async () => {
        const label = await newLabel(as.owner, null)
        await insert(as.owner, address, option(label))
        await expect(remove(as.owner, 'core/labels', label)).rejects.toMatchObject(taken)
    })
})

describe('classifications', () => {
    const address = 'core/classifications'

    test('a user reads only own results, and a guest none', async () => {
        for (const client of [seeded.owner, seeded.member]) {
            const found = await rows(client, address)
            expect(found.map(row => row.user)).toEqual([client.id])
        }
        expect(await ids(as.admin, address)).toEqual([])
        expect(await ids(as.guest, address)).toEqual([])
        expect(await ids(seeded.guest, address)).toEqual([])
    })

    test('no client writes a result', async () => {
        for (const client of [seeded.owner, seeded.member, as.admin]) {
            await refusesEveryWrite(
                client,
                address,
                {
                    id: newId(),
                    app: 'widgets',
                    collection: 'widgets/orders',
                    record_id: newId(),
                    user: client.id,
                    created: Date.now(),
                },
                { label_name: 'x' }
            )
        }
    })

    test('a result stays when its row of the classifier is deleted', async () => {
        const [result] = await rows(seeded.member, address)
        await remove(as.owner, 'core/classifier_labels', String(result?.classifier_label))
        expect(await rows(seeded.member, address)).toEqual([
            expect.objectContaining({ classifier_label: null, label_name: 'Seeded option' }),
        ])
    })
})

describe('classifier_usage', () => {
    const address = 'core/classifier_usage'

    test('an owner and an admin read it, and no client writes it', async () => {
        for (const client of [as.owner, as.admin]) {
            expect(await rows(client, address)).toEqual([
                expect.objectContaining({ calls: 3, cost_usd: 0.25 }),
            ])
        }
        for (const client of [as.member, as.guest, seeded.guest]) {
            expect(await ids(client, address)).toEqual([])
        }
        for (const role of ROLES) {
            await refusesEveryWrite(
                as[role],
                address,
                { id: newId(), month: '2000-01' },
                { calls: 0 }
            )
        }
    })
})
