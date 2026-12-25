// The routes that run a report, on a real server. Each run has the rights of its reader: the owner of a report counts only
// for who can open its definition.
import { newId } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { insert } from '@tinycld/core/server/internal/schema-client'
import { linesOf } from '@tinycld/core/server/internal/server-log'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import {
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import type { ParamOptionsPage } from '@tinycld/core/shared/internal/reports/types'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
    type Answer,
    ORDERS,
    partsParam,
    plainOrders,
    post,
    REPORTS,
    type RouteWorld,
    rowsOf,
    run,
    SHORT_RUN,
    startRouteWorld,
} from './testing/route-world'

const OPTIONS = 'widgets/reports/param-options'

let world: RouteWorld

beforeAll(async () => {
    world = await startRouteWorld()
})

afterAll(async () => {
    await world?.stop()
})

const NO_ACCESS = { error: { code: 'no_access', message: 'You cannot view this report.' } }

/** The rows of each reader, by their own rights. The guest sees the order of a team, and not the team. */
const ADMIN_ROWS = [
    ['Alpha', 'Red', 100],
    ['Beta', 'Blue', 200],
    ['Epsilon', 'Red', 1000],
    ['total', 1300],
]
const MEMBER_ROWS = [
    ['Alpha', 'Red', 100],
    ['Beta', 'Blue', 200],
    ['Delta', 'Blue', 40],
    ['total', 340],
]
const GUEST_ROWS = [
    ['Gamma', 'Guests', 5],
    ['Zeta', null, 2],
    ['total', 7],
]

describe('a report runs with the rights of its reader', () => {
    test('the owner of the report gives no right and takes none away', async () => {
        const { admin, member, guest, addReport, probe } = world
        const reportId = await addReport(guest, ORDERS, { published: true })
        const answers = async () => {
            const all: Answer[] = []
            for (const reader of [admin, member, guest]) {
                const saved = await run(reader, { reportId })
                expect(saved.status, saved.text).toBe(200)
                // The same definition as a draft has no owner at all
                expect((await run(reader, { spec: ORDERS })).body).toEqual(saved.body)
                all.push(saved.body)
            }
            return all
        }
        const ofGuest = await answers()
        expect(ofGuest.map(rowsOf)).toEqual([ADMIN_ROWS, MEMBER_ROWS, GUEST_ROWS])

        await probe({
            op: 'update',
            collection: REPORTS,
            id: reportId,
            values: { owner: admin.id },
        })
        // The guest can now read the definition only by a share
        await probe({
            op: 'create',
            collection: 'core/report_shares',
            values: { report: reportId, user: guest.id, role: 'viewer' },
        })
        expect(await answers()).toEqual(ofGuest)
        await probe({
            op: 'update',
            collection: REPORTS,
            id: reportId,
            values: { owner: guest.id },
        })
        expect(await answers()).toEqual(ofGuest)
    })

    test('the heading, the currency and the lines of the header are those of the reader', async () => {
        const { admin, member, guest, teams, addReport } = world
        const reportId = await addReport(guest, ORDERS, { published: true })
        const body = { reportId, params: { teams: [teams.blue] } }
        const [ofAdmin, ofMember, ofGuest] = [
            (await run(admin, body)).body,
            (await run(member, body)).body,
            (await run(guest, body)).body,
        ]
        const headOf = ({ heading, headerLines, columns }: typeof ofAdmin) => ({
            heading,
            headerLines,
            currency: columns?.find(({ id }) => id === 'amount')?.currency,
        })
        const ofStaff = { heading: 'Acme', headerLines: ['Teams: Blue'], currency: 'EUR' }
        expect(headOf(ofAdmin)).toEqual(ofStaff)
        expect(headOf(ofMember)).toEqual(ofStaff)
        // The guest named a team that the guest cannot see
        expect(headOf(ofGuest)).toEqual({
            heading: 'Guest Ltd',
            headerLines: [''],
            currency: 'USD',
        })
        expect(rowsOf(ofMember)).toEqual([
            ['Beta', 'Blue', 200],
            ['Delta', 'Blue', 40],
            ['total', 240],
        ])
    })

    test('a source refuses the reader and not the owner of the report', async () => {
        const { admin, member, guest, addReport } = world
        const reportId = await addReport(guest, plainOrders('widgets.staff'), { published: true })
        expect(rowsOf((await run(member, { reportId })).body)).toEqual(MEMBER_ROWS)
        const ofGuest = await run(guest, { reportId })
        expect(ofGuest).toMatchObject({
            status: 403,
            body: { error: { code: 'reader_refused', message: 'Only the staff can see this.' } },
        })
        expect(await run(admin, { reportId })).toMatchObject({
            status: 409,
            body: { error: { message: 'Choose a branch first.' } },
        })
    })

    test('the labels of a param are those that the reader can see', async () => {
        const { admin, guest, teams, addReport } = world
        const reportId = await addReport(admin, ORDERS, { published: true })
        const ask = (who: typeof admin, source: object) =>
            post(who, 'widgets/reports/param-options', {
                ...source,
                param: 'teams',
                values: [teams.red, teams.blue, teams.own],
                today: '2026-12-25',
            })
        const both = [
            { value: teams.blue, label: 'Blue' },
            { value: teams.red, label: 'Red' },
        ]
        expect((await ask(admin, { reportId })).body).toEqual({ options: both, groups: [] })
        const ofGuest = await ask(guest, { spec: ORDERS })
        expect(ofGuest.body).toEqual({
            options: [{ value: teams.own, label: 'Guests' }],
            groups: [],
        })
        // The guest has no share of this report
        expect(await ask(guest, { reportId })).toMatchObject({ status: 403, body: NO_ACCESS })
    })
})

describe('who can open a saved report', () => {
    test('a report that is not there and one that the reader cannot read have one answer', async () => {
        const { admin, member, addReport } = world
        const reportId = await addReport(admin, ORDERS)
        const hidden = await run(member, { reportId })
        expect(hidden).toMatchObject({ status: 403, body: NO_ACCESS })
        for (const id of [newId(), 'x', '', 'a'.repeat(2000)]) {
            const missing = await run(member, { reportId: id })
            expect({ id, status: missing.status, text: missing.text }).toEqual({
                id,
                status: 403,
                text: hidden.text,
            })
        }
    })

    test('a share through a group opens it until the group loses the person', async () => {
        const { admin, member, owner, addReport, probe } = world
        const reportId = await addReport(admin, ORDERS)
        const group = newId()
        await insert(owner, 'user_groups', { id: group, name: `Readers ${group}` })
        await insert(admin, 'core/report_shares', {
            id: newId(),
            report: reportId,
            group_id: group,
            role: 'viewer',
        })
        expect((await run(member, { reportId })).status).toBe(403)
        const seat = await insert(owner, 'group_members', {
            id: newId(),
            group_id: group,
            user: member.id,
        })
        expect(rowsOf((await run(member, { reportId })).body)).toEqual(MEMBER_ROWS)
        await probe({ op: 'delete', collection: 'group_members', id: seat.id })
        expect(await run(member, { reportId })).toMatchObject({ status: 403, body: NO_ACCESS })
    })

    test('a disabled person runs nothing', async () => {
        const { clients, owner } = world
        const left = await clients.signIn('member')
        expect((await run(left, { spec: ORDERS })).status).toBe(200)
        const answer = await owner.fetch(`/api/auth/admin/users/${left.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ disabled: true }),
        })
        expect(answer.status, await answer.text()).toBe(200)
        expect((await run(left, { spec: ORDERS })).status).toBe(401)
    })

    test('nobody without a session runs a report', async () => {
        const visitor = { fetch: world.server.fetch }
        expect((await run(visitor, { spec: ORDERS })).status).toBe(401)
        const options = await post(visitor, 'widgets/reports/param-options', { spec: ORDERS })
        expect(options.status).toBe(401)
    })

    // A run answers a POST, and the server asks the scope `write` for each POST of a token
    test('an API token that only reads gets the sources and no run', async () => {
        const auth = createAuth({
            url: world.server.url,
            storage: memoryStorage(),
            plainStorage: memoryStorage(),
        })
        await auth.signIn('user@tinycld.org', 'TestUser1234!')
        await auth.reauth({ password: 'TestUser1234!' })
        const tokenOf = async (scopes: ('read' | 'write')[]) => {
            const { token } = await auth.createApiToken({
                name: 'Script',
                scopes,
                expiresInDays: 1,
            })
            const authorization = `Bearer ${token}`
            const fetchAs: typeof world.server.fetch = (path, init) =>
                world.server.fetch(path, { ...init, headers: { ...init?.headers, authorization } })
            return { fetch: fetchAs }
        }
        const reads = await tokenOf(['read'])
        expect((await reads.fetch('/api/core/reports/sources')).status).toBe(200)
        expect(await run(reads, { spec: ORDERS })).toMatchObject({
            status: 403,
            body: { error: { code: 'insufficient_scope' } },
        })
        expect((await run(await tokenOf(['read', 'write']), { spec: ORDERS })).status).toBe(200)
    })
})

describe('the request of a run', () => {
    const problem = (path: string) => ({ problems: { [path]: { code: 'invalid' } } })
    const zone = { name: 'UTC', changes: [[0, 0]] }

    test.each([
        ['has no definition', {}, {}],
        ['has two definitions', { spec: ORDERS, reportId: 'r' }, {}],
        [
            'has a part that no run has',
            { spec: ORDERS, source: 'widgets.orders' },
            problem('source'),
        ],
        [
            'has an option that no run has',
            { spec: ORDERS, options: { page: 2 } },
            problem('options.page'),
        ],
        ['has a broken limit', { spec: ORDERS, options: { limit: 1.5 } }, problem('options.limit')],
        ['has a limit of 0', { spec: ORDERS, options: { limit: 0 } }, problem('options.limit')],
        ['has a limit below 0', { spec: ORDERS, options: { limit: -1 } }, problem('options.limit')],
        ['has a wrong sort', { spec: ORDERS, options: { sort: 'title' } }, problem('options.sort')],
        [
            'has a clock with no order',
            {
                spec: ORDERS,
                options: {
                    zone: {
                        name: 'X',
                        changes: [
                            [5, 0],
                            [1, 0],
                        ],
                    },
                },
            },
            problem('options.zone'),
        ],
        ['has a query with a number', { spec: ORDERS, query: { a: 1 } }, problem('query.a')],
        [
            'has a day that is none',
            { spec: ORDERS, options: { today: '2026-02-30', zone } },
            problem('options.today'),
        ],
        ['is a list', [], {}],
        ['is no JSON', '{', {}],
        ['is empty', '', {}],
        ['has too many levels', `{"spec":${'['.repeat(200_000)}`, {}],
        [
            'has closed lists on too many levels',
            `{"spec":${'['.repeat(60_000)}${']'.repeat(60_000)}}`,
            {},
        ],
    ])('is refused when it %s', async (_name, body, wanted) => {
        const answer = await run(world.member, body)
        expect(answer.status, answer.text).toBe(400)
        expect(answer.body).toMatchObject({ error: { message: expect.any(String) }, ...wanted })
        expect(answer.body.error?.message).not.toMatch(/token|stack|Unexpected/)
    })

    test('the refusal of two definitions and of none says what to send', async () => {
        const { member } = world
        const messageOf = async (body: object) => (await run(member, body)).body.error?.message
        expect(await messageOf({})).toBe('The request has no spec and no reportId.')
        expect(await messageOf({ spec: ORDERS, reportId: 'r' })).toBe(
            'The request has a spec or a reportId, not both.'
        )
    })

    test('a definition has the limits of a saved one', async () => {
        const large = { ...ORDERS, emptyText: 'x'.repeat(MOST_DEFINITION_BYTES) }
        const many = { ...ORDERS, pad: Array.from({ length: MOST_DEFINITION_PARTS }, () => 0) }
        for (const spec of [large, many]) {
            const answer = await run(world.member, { spec })
            expect(answer.status).toBe(400)
            expect(answer.body).toMatchObject({ problems: { spec: { code: 'spec_too_large' } } })
        }
    })

    test('a run opens a page, and the cursor gives the next one', async () => {
        const { member } = world
        const first = await run(member, { spec: plainOrders(), options: { limit: 2 } })
        expect(first.body.rows?.filter(({ kind }) => kind === 'detail')).toHaveLength(2)
        const cursor = first.body.page?.next
        const next = await run(member, { spec: plainOrders(), options: { limit: 2, cursor } })
        expect(rowsOf(next.body)[0]).toEqual(['Delta', 'Blue', 40])
        const wrong = await run(member, { spec: plainOrders(), options: { cursor: 'nope' } })
        expect(wrong).toMatchObject({ status: 400, body: problem('options.cursor') })
    })
})

describe('the definition of a run', () => {
    test('each problem has its path, also in a stored definition', async () => {
        const { member, addReport } = world
        const unknown = plainOrders('widgets.orders', {
            columns: [{ id: 'x', path: [{ field: 'nope' }] }],
        })
        const wanted = {
            status: 422,
            body: {
                error: { message: 'The report names something that does not exist.' },
                problems: { 'columns.0.path.0.field': { code: 'unknown_field' } },
            },
        }
        expect(await run(member, { spec: unknown })).toMatchObject(wanted)
        const reportId = await addReport(member, unknown)
        expect(await run(member, { reportId })).toMatchObject(wanted)
        expect(await run(member, { spec: { ...ORDERS, version: 3 } })).toMatchObject({
            status: 400,
            body: {
                error: { message: 'The report is not valid.' },
                problems: { version: { code: 'invalid' } },
            },
        })
    })

    test('a param and a sort that the report does not have are refused by path', async () => {
        const { member } = world
        const params = await run(member, { spec: ORDERS, params: { nope: 1 } })
        expect(params).toMatchObject({ status: 400, body: { problems: { 'params.nope': {} } } })
        const sort = await run(member, { spec: ORDERS, options: { sort: [{ col: 'nope' }] } })
        expect(sort).toMatchObject({
            status: 422,
            body: { problems: { 'options.sort.0.col': {} } },
        })
    })

    test('a condition of the options that reads the groups picked from them is refused', async () => {
        const [teams] = ORDERS.params
        const spec = {
            ...ORDERS,
            params: [
                {
                    ...teams,
                    optionsFrom: {
                        ...teams?.optionsFrom,
                        group: [{ field: 'name' }],
                        where: {
                            op: 'in',
                            args: [{ path: [{ field: 'id' }] }, { param: 'teams' }],
                        },
                    },
                },
            ],
        }
        const answer = await run(world.member, { spec, params: { teams: [{ group: 'Red' }] } })
        expect(answer.status, answer.text).toBe(400)
        expect(answer.body.problems).toEqual({
            'params.0.optionsFrom.where': {
                code: 'invalid',
                message: 'the options of "teams" read a group picked from them',
            },
        })
    })

    test('a report runs only at the address of the package of its source', async () => {
        const answer = await run(world.member, { spec: plainOrders('gadgets.orders') })
        expect(answer).toMatchObject({
            status: 400,
            body: { problems: { source: { code: 'wrong_package' } } },
        })
    })
})

describe('a report with a pivot, a statement or child rows', () => {
    const amount = { id: 'amount', path: [{ field: 'amount' }], aggregate: 'sum' }
    const byTeam = (rest: object) => ({
        version: 4,
        source: 'widgets.orders',
        columns: [{ id: 'team', path: [{ link: 'team' }] }, amount],
        groups: [{ id: 'byTeam', col: 'team' }],
        ...rest,
    })
    const bodyOf = async (who: Parameters<typeof run>[0], spec: object) => {
        const { status, body, text } = await run(who, { spec })
        expect(status, text).toBe(200)
        return body
    }

    test('the columns of a pivot are those of the orders that the reader sees', async () => {
        const { admin, member, guest } = world
        const spec = byTeam({ pivot: { path: [{ field: 'title' }], cell: 'amount' } })
        const headings = async (who: typeof member) => {
            const { columns = [] } = await bodyOf(who, spec)
            return columns.filter(({ id }) => id.startsWith('amount.p')).map(({ label }) => label)
        }
        expect(await headings(admin)).toEqual(['Alpha', 'Beta', 'Epsilon'])
        expect(await headings(member)).toEqual(['Alpha', 'Beta', 'Delta'])
        expect(await headings(guest)).toEqual(['Gamma', 'Zeta'])
    })

    test('the lines of a statement have the amounts of the reader', async () => {
        const { admin, member, guest, teams } = world
        const layout = [
            { section: 'blue', title: 'Blue', key: teams.blue },
            {
                row: 'twice',
                label: 'Twice',
                formula: { op: 'add', args: [{ subtotal: 'blue' }, { subtotal: 'blue' }] },
            },
        ]
        const twice = async (who: typeof member) => {
            const { rows = [] } = await bodyOf(who, byTeam({ layout }))
            return rows.find(({ id }) => id === 'c:twice')?.cells.amount
        }
        expect(await twice(admin)).toBe(400)
        expect(await twice(member)).toBe(480)
        // The guest has an order of this team and cannot see the team, so the order has no team
        expect(await twice(guest)).toBe(0)
    })

    test('the child rows are those that the reader sees', async () => {
        const { admin, member, guest } = world
        const child = [{ link: 'orders', mode: 'nest' }, { field: 'title' }]
        const spec = {
            version: 4,
            source: 'widgets.teams',
            noTotal: true,
            columns: [
                { id: 'name', path: [{ field: 'name' }] },
                { id: 'order', path: child },
            ],
            sort: [{ col: 'name' }],
        }
        const orders = async (who: typeof member) => {
            const { rows = [] } = await bodyOf(who, spec)
            return rows.filter(({ parent }) => parent).map(({ cells }) => cells.order)
        }
        expect(await orders(admin)).toEqual(['Beta', 'Alpha', 'Epsilon'])
        expect(await orders(member)).toEqual(['Beta', 'Delta', 'Alpha'])
        expect(await orders(guest)).toEqual(['Gamma'])
    })

    test('a figure opens another report only for a person who can open that report', async () => {
        const { member, guest, owner, admin, server, probe, shipped, teams } = world
        await run(member, { spec: plainOrders() })
        await settleJobs(server)
        const target = await shipped('widgets.of_team')
        const drill = {
            report: 'widgets.of_team',
            levels: { byTeam: { team: { groupKey: 'byTeam' } } },
        }
        const [team] = byTeam({}).columns
        const spec = byTeam({ columns: [team, { ...amount, drill }] })
        const opened = async (who: typeof member) => {
            const { columns = [], rows = [] } = await bodyOf(who, spec)
            const cells = rows.map(({ cells }) => cells['amount@drill']).filter(Boolean)
            return { drill: columns.find(({ id }) => id === 'amount')?.drill, cells }
        }
        const nothing = { drill: undefined, cells: [] }
        const params = { team: teams.blue }
        const seen = await opened(member)
        expect(seen.drill).toEqual({ reportId: target.id, title: 'Orders of a team' })
        expect(seen.cells).toEqual(expect.arrayContaining([params, { team: teams.red }]))
        expect(rowsOf((await run(member, { reportId: target.id, params })).body)).toEqual([
            ['Beta', undefined, 200],
            ['Delta', undefined, 40],
            ['total', 240],
        ])
        // A guest reads only a report of their own or one that a person shared
        expect(await opened(guest)).toEqual(nothing)

        const publish = (published: boolean) =>
            probe({ op: 'update', collection: REPORTS, id: target.id, values: { published } })
        await publish(false)
        expect(await opened(member)).toEqual(nothing)
        // Only the person who owns it can open it now
        for (const manager of [owner, admin]) {
            const { drill: link } = await opened(manager)
            expect(link?.reportId).toBe(manager.id === target.owner ? target.id : undefined)
        }
        await publish(true)
        expect(await opened(member)).toEqual(seen)
    })
})

describe('the query of the page', () => {
    test('takes rows away, and never adds one that the rules hide', async () => {
        const spec = plainOrders('widgets.scoped')
        const found = async (query?: object) =>
            rowsOf((await run(world.member, { spec, query })).body)
        expect(await found({ title: 'Alpha' })).toEqual([
            ['Alpha', 'Red', 100],
            ['total', 100],
        ])
        const wrong = [{ title: 'Gamma' }, { title: 'x' }, { other: 'Alpha' }, {}, undefined]
        for (const query of wrong) {
            expect(await found(query), JSON.stringify(query)).toEqual([['total', 0]])
        }
    })

    test('counts in a lookup into the source', async () => {
        const size = {
            id: 'size',
            formula: {
                op: 'lookup',
                source: 'widgets.branch_parts',
                value: { path: [{ field: 'size' }] },
                pick: 'sum',
            },
        }
        const spec = {
            version: 4,
            source: 'widgets.parts',
            noTotal: true,
            columns: [{ id: 'name', path: [{ field: 'name' }] }, size],
            sort: [{ col: 'name' }],
        }
        const sizes = async (query: object) => {
            const { body, text } = await run(world.member, { spec, query })
            return body.rows?.map(({ cells }) => cells.size) ?? text
        }
        expect(await sizes({ branch: 'north' })).toEqual([4, 4, 4])
        expect(await sizes({ branch: 'south' })).toEqual([2, 2, 2])
        const nothing = await sizes({ branch: 'x' })
        expect([0, null]).toContain(nothing[0])
        for (const query of [{}, { branch: '' }]) expect(await sizes(query)).toEqual(nothing)
    })

    test('gives no rows and no error for a text that is no number', async () => {
        const spec = {
            version: 4,
            source: 'widgets.sized_parts',
            noTotal: true,
            columns: [{ id: 'name', path: [{ field: 'name' }] }],
        }
        const names = async (query: object) => {
            const { body, text } = await run(world.member, { spec, query })
            return body.rows?.map(({ cells }) => cells.name) ?? text
        }
        expect(await names({ size: '2' })).toEqual(['Bolt'])
        for (const query of [{}, { size: 'abc' }, { size: '' }, { size: 'Infinity' }]) {
            expect(await names(query), JSON.stringify(query)).toEqual([])
        }
    })

    test('counts in the options of a param', async () => {
        const spec = partsParam('widgets.branch_parts')
        const found = async (query?: object, rest: object = {}) => {
            const { body } = await post(world.member, OPTIONS, {
                ...{ spec, param: 'parts', today: '2026-12-25', query },
                ...rest,
            })
            return body
        }
        const north = await found({ branch: 'north' })
        expect(north).toEqual({
            options: [
                { value: 'Cog', label: 'Cog', group: 'brass' },
                { value: 'Axle', label: 'Axle', group: 'steel' },
            ],
            groups: [
                { value: 'brass', label: 'brass' },
                { value: 'steel', label: 'steel' },
            ],
        })
        const none = { options: [], groups: [] }
        for (const query of [{ branch: 'x' }, { branch: '' }, {}, undefined]) {
            expect(await found(query), JSON.stringify(query)).toEqual(none)
            expect(await found(query, { values: ['Axle'] })).toEqual(none)
        }
    })
})

describe('what stops a run', () => {
    test('a run past its time is 408', async () => {
        const body = { spec: plainOrders('widgets.slow'), options: { limit: SHORT_RUN } }
        expect(await run(world.member, body)).toMatchObject({
            status: 408,
            body: { error: { code: 'timeout', message: 'The report took too long to run.' } },
        })
    })

    test('a sum that is too large is 422', async () => {
        // Another person, so the totals of the other tests stay
        const rich = await world.clients.signIn('member')
        for (const title of ['One', 'Two']) {
            await insert(rich, 'widgets/orders', {
                id: newId(),
                owner: rich.id,
                open: false,
                title,
                amount: Number.MAX_SAFE_INTEGER,
            })
        }
        expect(await run(rich, { spec: plainOrders() })).toMatchObject({
            status: 422,
            body: {
                error: { code: 'amount_too_large', message: 'An amount is too large to total.' },
                problems: { spec: { code: 'amount_too_large' } },
            },
        })
    })

    test('an error of a package says nothing to the reader, and the log has it', async () => {
        const answer = await run(world.member, { spec: plainOrders('widgets.faulty') })
        expect(answer).toMatchObject({
            status: 500,
            body: { error: { code: 'server_error', message: 'The report could not run.' } },
        })
        expect(answer.text).not.toContain('secret')
        expect(linesOf(world.logs, 'secret of the package')).not.toEqual([])
    })

    test('the end of the memory is a failure and no result', async () => {
        const answer = await run(world.member, { spec: plainOrders('widgets.hungry') })
        expect(answer.status, answer.text).toBe(500)
        expect(answer.body.rows).toBeUndefined()
    })
})

describe('when an open report runs again', () => {
    test('the topics are the collections that the run and the rules read', async () => {
        const { body } = await run(world.member, { spec: plainOrders() })
        // The rules read the role of the reader. The server does not name `users` for it, so the route does
        expect(body.topics).toEqual([
            'users',
            'widgets/companies',
            'widgets/orders',
            'widgets/teams',
        ])
        expect(body.manual).toBeUndefined()
    })

    test('the next run has the new role of the reader', async () => {
        const { clients, owner } = world
        const moved = await clients.signIn('member')
        const spec = plainOrders()
        expect(rowsOf((await run(moved, { spec })).body)).toHaveLength(3)
        const answer = await owner.fetch(`/api/auth/admin/users/${moved.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ role: 'guest' }),
        })
        expect(answer.status, await answer.text()).toBe(200)
        expect(rowsOf((await run(moved, { spec })).body)).toEqual([['total', 0]])
    })

    test('a shipped report of a quiet source is live when the package says so', async () => {
        const { member, server, shipped } = world
        // The first run of this file asked for the work that ships the reports, and it did not wait for it
        await run(member, { spec: plainOrders() })
        await settleJobs(server)
        const [live, quiet] = [
            await shipped('widgets.all_live'),
            await shipped('widgets.all_quiet'),
        ]
        const resultOf = async (body: object) => (await run(member, body)).body
        expect(await resultOf({ reportId: live.id })).toMatchObject({
            topics: ['users', 'widgets/notes'],
        })
        const byHand = { topics: [], manual: true }
        expect(await resultOf({ reportId: quiet.id })).toMatchObject(byHand)
        // The builder shows a draft, and it is not the shipped report
        expect(await resultOf({ spec: live.spec })).toMatchObject(byHand)
    })
})

describe('the labels of a param', () => {
    const ask = (body: object) =>
        post(world.member, OPTIONS, {
            spec: ORDERS,
            param: 'teams',
            today: '2026-12-25',
            ...body,
        })

    test.each([
        ['a param that takes no options', { param: 'nope', values: ['a'] }, 'param'],
        ['too many values', { values: Array.from({ length: 1001 }, (_, i) => `v${i}`) }, 'values'],
        ['values with a search', { values: ['a'], search: 'b' }, 'values'],
        ['a search that is too long', { search: 'x'.repeat(201) }, 'search'],
        ['a limit of nothing', { limit: 0 }, 'limit'],
        ['a limit below 0', { limit: -1 }, 'limit'],
        ['a limit that is too large', { limit: 1001 }, 'limit'],
        ['a group of a param with no groups', { group: 'north' }, 'group'],
        ['an unknown part', { page: 1 }, 'page'],
        ['no day', { today: undefined }, 'today'],
    ])('%s is refused by path', async (_name, body, path) => {
        const answer = await ask(body)
        expect(answer.status, answer.text).toBe(400)
        expect(Object.keys(answer.body.problems ?? {})).toEqual([path])
    })

    test('a cursor of another list is refused by path', async () => {
        const { status, body } = await ask({ after: 'x' })
        expect(status).toBe(400)
        expect(Object.keys(body.problems ?? {})).toEqual(['after'])
    })
})

describe('a page of the options of a param', () => {
    type Who = Parameters<typeof post>[0]
    const ask = (who: Who, body: object = {}, from?: object) =>
        post(who, OPTIONS, {
            spec: partsParam('widgets.parts', from),
            param: 'parts',
            today: '2026-12-25',
            ...body,
        })
    const size = { path: [{ field: 'size' }] }
    const isPositive = { op: 'gt', args: [{ op: 'mul', args: [size, size] }, { value: 0 }] }
    const name = { path: [{ field: 'name' }] }
    /** It fails on the part of the guest. */
    const labelFormula = { op: 'if', args: [isPositive, name, name] }

    test.each<[string, object | undefined]>([
        ['a label from a field', undefined],
        ['a label formula that fails on a hidden row', { label: undefined, labelFormula }],
        ['a where that fails on a hidden row', { where: isPositive }],
        [
            'both, below a condition on a field',
            {
                label: undefined,
                labelFormula,
                where: {
                    op: 'and',
                    args: [{ op: 'ne', args: [name, { value: 'x' }] }, isPositive],
                },
            },
        ],
    ])('tells nothing of a hidden row: %s', async (_name, from) => {
        const { member } = world
        const labelsOf = async (body: object) => {
            const answer = await ask(member, body, from)
            expect(answer.status, answer.text).toBe(200)
            expect(answer.text).not.toContain('ecret')
            const { options, ...rest } = answer.body as unknown as ParamOptionsPage
            return { labels: options.map(({ label }) => label), ...rest }
        }
        const groups = [
            { value: 'brass', label: 'brass' },
            { value: 'steel', label: 'steel' },
        ]
        // The hidden part would be a third group and a fourth option, so a full page would have a next one
        expect(await labelsOf({ limit: 3 })).toEqual({ labels: ['Cog', 'Axle', 'Bolt'], groups })
        const first = await labelsOf({ limit: 2 })
        expect(first).toMatchObject({ labels: ['Cog', 'Axle'], groups })
        expect(await labelsOf({ limit: 1, after: first.next })).toEqual({
            labels: ['Bolt'],
            groups: [],
        })
        const nothing = { labels: [], groups: [] }
        expect(await labelsOf({ search: 'SECRET' })).toEqual(nothing)
        expect(await labelsOf({ group: 'secret' })).toEqual({ labels: [], groups })
        expect(await labelsOf({ values: ['Secret', 'Bolt'] })).toEqual({
            labels: ['Bolt'],
            groups: [],
        })
        expect(await labelsOf({ search: 'CO' })).toEqual({
            labels: ['Cog'],
            groups: [{ value: 'brass', label: 'brass' }],
        })
    })

    test('the person who sees the row gets it, and the error of the formula', async () => {
        const { guest } = world
        expect((await ask(guest)).body).toEqual({
            options: [{ value: 'Secret', label: 'Secret', group: 'secret' }],
            groups: [{ value: 'secret', label: 'secret' }],
        })
        for (const from of [{ label: undefined, labelFormula }, { where: isPositive }]) {
            expect(await ask(guest, {}, from)).toMatchObject({
                status: 422,
                body: { error: { code: 'amount_too_large' } },
            })
        }
    })

    test('a search in a script that is not Latin, and a sign of a pattern', async () => {
        const other = await world.clients.signIn('member')
        for (const text of ['Émile', 'Ωmega', '100%']) {
            await insert(other, 'widgets/parts', {
                ...{ id: newId(), owner: other.id, open: false },
                ...{ name: text, kind: 'mine', branch: 'south', size: 1 },
            })
        }
        const found = async (search: string) => {
            const { body } = await ask(other, { search })
            const { options } = body as unknown as ParamOptionsPage
            return options.map(({ label }) => label)
        }
        expect(await found('éMI')).toEqual(['Émile'])
        expect(await found('ωMEGA')).toEqual(['Ωmega'])
        expect(await found('%')).toEqual(['100%'])
    })
})

test.each([
    'run',
    'sources',
])('the route %s works when the work on a new build cannot start', async name => {
    const { member, probe, logs } = world
    await probe({ op: 'stop' })
    const before = linesOf(logs, 'the work on a new build did not start').length
    const answer =
        name === 'run'
            ? await run(member, { spec: plainOrders() })
            : await member.fetch('/api/core/reports/sources')
    await probe({ op: 'go' })
    expect(answer.status).toBe(200)
    expect(linesOf(logs, 'the work on a new build did not start').length).toBe(before + 1)
})
