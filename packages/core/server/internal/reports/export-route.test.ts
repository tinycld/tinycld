// The export route on a real server. A file has the rights of the person who asks for it, as a run has. `routes.test.ts` has the
// checks that both routes share; here are those that a file could break alone.
import { newId } from '@ferrobase/client'
import { insert, type SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { linesOf } from '@tinycld/core/server/internal/server-log'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { readSheet } from './export/testing/cells'
import {
    type Answer,
    apiTokens,
    asImpersonator,
    ORDERS,
    partsParam,
    plainOrders,
    REPORTS,
    type RouteWorld,
    startRouteWorld,
} from './testing/route-world'

const FORMATS = ['csv', 'xlsx', 'pdf'] as const
/** The words for the zone of a request can start one of the failures below. */
const SHORT = 'short time'
const NO_AUDIT = 'no audit'
/** The total of a report whose read breaks. */
const BROKEN = 7731
/** The memory for the groups of a report. */
const MOST_BYTES = 20_000

let world: RouteWorld

beforeAll(async () => {
    world = await startRouteWorld({
        'reports/export-route.ts': [
            ['rows: 1_000_000', 'rows: 8'],
            ['rows: 10_000', 'rows: 6'],
            ['withinTime(EXPORT_MS', `withinTime(body.zoneWords === '${SHORT}' ? 300 : EXPORT_MS`],
            [
                "verb: 'report.export'",
                `verb: body.zoneWords === '${NO_AUDIT}' ? '' : 'report.export'`,
            ],
            [
                'resourceId: reportId',
                `resourceId: body.zoneWords === '${NO_AUDIT}' ? null : reportId`,
            ],
        ],
        'reports/packed.ts': [['BLOCK = 64', 'BLOCK = 1']],
        'reports/engine/run/packed-rows.ts': [
            ['MOST_BYTES = 2 * 1024 * 1024', `MOST_BYTES = ${MOST_BYTES}`],
        ],
        'reports/engine/run/file.ts': [
            ['BATCH_ROWS = 200', 'BATCH_ROWS = 2'],
            // The total is the first row of its batch
            [
                'yield entries.map(({ row }) => row)',
                `{
                    if (entries[0]?.row.cells.amount === ${BROKEN}) throw new Error('the read broke')
                    yield entries.map(({ row }) => row)
                }`,
            ],
        ],
    })
})

afterAll(async () => {
    await world?.stop()
})

type Who = Pick<SignedInClient, 'fetch'>

const bodyOf = (reportId: string, rest: object = {}) => ({
    reportId,
    format: 'csv',
    options: { today: '2026-12-25' },
    hour12: false,
    ...rest,
})

const ask = ({ fetch }: Who, body: unknown) =>
    fetch('/api/widgets/reports/export', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
    })

async function refusalOf(who: Who, body: unknown) {
    const answer = await ask(who, body)
    const text = await answer.text()
    return { status: answer.status, text, body: JSON.parse(text) as Answer }
}

async function bytesOf(who: Who, reportId: string, rest?: object) {
    const answer = await ask(who, bodyOf(reportId, rest))
    const bytes = new Uint8Array(await answer.arrayBuffer())
    expect(answer.status, new TextDecoder().decode(bytes.subarray(0, 500))).toBe(200)
    return bytes
}

/** The lines of a CSV file below its headings. */
async function linesOfCsv(who: Who, reportId: string, rest?: object) {
    const text = new TextDecoder().decode(await bytesOf(who, reportId, rest))
    return text.trimEnd().split('\r\n').slice(1)
}

const MEMBER_LINES = ['Alpha,Red,1.00', 'Beta,Blue,2.00', 'Delta,Blue,0.40', 'Total,,3.40']
const NO_ACCESS = { error: { code: 'no_access', message: 'You cannot view this report.' } }

describe('a file has the rights of the person who asks for it', () => {
    test('the owner of the report gives no right and takes none away', async () => {
        const { admin, member, guest, addReport } = world
        for (const owner of [guest, admin]) {
            const reportId = await addReport(owner, ORDERS, { published: true })
            expect(await linesOfCsv(admin, reportId)).toEqual([
                'Alpha,Red,1.00',
                'Beta,Blue,2.00',
                'Epsilon,Red,10.00',
                'Total,,13.00',
            ])
            expect(await linesOfCsv(member, reportId)).toEqual(MEMBER_LINES)
            // The guest reads the definition of another person only by a share
            if (owner !== guest) {
                await insert(admin, 'core/report_shares', {
                    id: newId(),
                    report: reportId,
                    user: guest.id,
                    role: 'viewer',
                })
            }
            expect(await linesOfCsv(guest, reportId)).toEqual([
                'Gamma,Guests,0.05',
                'Zeta,(none),0.02',
                'Total,,0.07',
            ])
        }
    })

    test('the heading and the labels of the choices are those of the reader', async () => {
        const { member, guest, teams, addReport } = world
        const reportId = await addReport(guest, ORDERS, { published: true })
        const cellsOf = async (who: Who) => {
            const rest = { format: 'xlsx', params: { teams: [teams.blue] } }
            const sheet = readSheet(await bytesOf(who, reportId, rest))
            // A3 is the period, and the report has none
            return ['A1', 'A2', 'A4'].map(sheet.value)
        }
        expect(await cellsOf(member)).toEqual(['Acme', 'Orders', 'Teams: Blue'])
        const [heading, , choices] = await cellsOf(guest)
        expect(heading).toBe('Guest Ltd')
        expect(choices).not.toContain('Blue')
    })

    test('a source refuses the reader and not the owner of the report', async () => {
        const { admin, member, guest, addReport } = world
        const reportId = await addReport(guest, plainOrders('widgets.staff'), { published: true })
        expect(await linesOfCsv(member, reportId)).toEqual(MEMBER_LINES)
        expect(await refusalOf(guest, bodyOf(reportId))).toMatchObject({
            status: 403,
            body: { error: { code: 'reader_refused', message: 'Only the staff can see this.' } },
        })
        expect(await refusalOf(admin, bodyOf(reportId))).toMatchObject({
            status: 409,
            body: { error: { code: 'reader_refused', message: 'Choose a branch first.' } },
        })
    })

    test('a report that is not there and one that the reader cannot read have one answer', async () => {
        const { admin, member, addReport } = world
        const hidden = await refusalOf(member, bodyOf(await addReport(admin, ORDERS)))
        expect(hidden).toMatchObject({ status: 403, body: NO_ACCESS })
        for (const id of [newId(), 'x', '']) {
            expect(await refusalOf(member, bodyOf(id))).toEqual(hidden)
        }
    })

    test('a share through a group opens it until the group loses the person', async () => {
        const { admin, member, owner, addReport, probe } = world
        const reportId = await addReport(admin, ORDERS)
        const group = newId()
        await insert(owner, 'user_groups', { id: group, name: `Exporters ${group}` })
        await insert(admin, 'core/report_shares', {
            id: newId(),
            report: reportId,
            group_id: group,
            role: 'viewer',
        })
        const seat = await insert(owner, 'group_members', {
            id: newId(),
            group_id: group,
            user: member.id,
        })
        expect(await linesOfCsv(member, reportId)).toEqual(MEMBER_LINES)
        await probe({ op: 'delete', collection: 'group_members', id: seat.id })
        expect((await refusalOf(member, bodyOf(reportId))).status).toBe(403)
    })

    test('nobody without a session, no disabled person and no token that only reads gets a file', async () => {
        const { clients, owner, server, addReport } = world
        const reportId = await addReport(owner, ORDERS, { published: true })
        const body = bodyOf(reportId)
        expect((await ask({ fetch: server.fetch }, body)).status).toBe(401)

        const left = await clients.signIn('member')
        expect(await linesOfCsv(left, reportId)).toHaveLength(3)
        const answer = await owner.fetch(`/api/auth/admin/users/${left.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ disabled: true }),
        })
        expect(answer.status, await answer.text()).toBe(200)
        expect((await ask(left, body)).status).toBe(401)

        const tokenOf = await apiTokens(server)
        expect((await ask(await tokenOf(['read']), body)).status).toBe(403)
        expect((await ask(await tokenOf(['read', 'write']), body)).status).toBe(200)
    })

    test('the query of the page takes rows away, and never adds one that the rules hide', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders('widgets.scoped'))
        const found = (query?: object) => linesOfCsv(member, reportId, { query })
        expect(await found({ title: 'Alpha' })).toEqual(['Alpha,Red,1.00', 'Total,,1.00'])
        for (const query of [{ title: 'Gamma' }, { title: 'x' }, {}, undefined]) {
            expect(await found(query), JSON.stringify(query)).toEqual([])
        }
    })

    test('a report has its file only at the address of the package of its source', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders('gadgets.orders'))
        expect(await refusalOf(member, bodyOf(reportId))).toMatchObject({
            status: 400,
            body: { problems: { source: { code: 'wrong_package' } } },
        })
    })
})

// The square of the size is too large on the part of the guest only: an error would tell that the hidden row is there
describe('a file tells nothing of a hidden row', () => {
    const size = { path: [{ field: 'size' }] }
    const square = { op: 'mul', args: [size, size] }
    const isPositive = { op: 'gt', args: [square, { value: 0 }] }
    const plain = {
        version: 4,
        source: 'widgets.parts',
        columns: [{ id: 'name', path: [{ field: 'name' }] }],
        sort: [{ col: 'name' }],
    }
    const squared = { id: 'square', formula: square, format: 'number' }
    const byKind = {
        version: 4,
        source: 'widgets.parts',
        columns: [
            { id: 'kind', path: [{ field: 'kind' }] },
            { ...squared, aggregate: 'sum' },
        ],
        groups: [{ id: 'byKind', col: 'kind' }],
    }

    test.each<[string, object]>([
        ['a condition', { ...plain, filter: isPositive }],
        ['a column', { ...plain, columns: [...plain.columns, squared] }],
        ['a total', { ...plain, columns: [...plain.columns, { ...squared, aggregate: 'sum' }] }],
        ['a sort', { ...plain, columns: [...plain.columns, squared], sort: [{ col: 'square' }] }],
        [
            'a group',
            {
                ...plain,
                columns: [
                    { id: 'kind', path: [{ field: 'kind' }] },
                    ...plain.columns,
                    { ...squared, aggregate: 'sum' },
                ],
                groups: [{ id: 'byKind', col: 'kind', subtotals: true }],
            },
        ],
        ['a pivot', { ...byKind, pivot: { path: [{ field: 'branch' }], cell: 'square' } }],
        [
            'a statement',
            { ...byKind, layout: [{ section: 'one', title: 'One kind', key: 'secret' }] },
        ],
        [
            'a condition of the options of a choice',
            partsParam('widgets.parts', { where: isPositive }),
        ],
    ])('%s that fails on it', async (_name, spec) => {
        const { member, guest, addReport } = world
        const reportId = await addReport(guest, spec, { published: true })
        const isChoice = 'params' in spec
        const params = isChoice ? { parts: ['Bolt', 'Secret'] } : {}
        for (const format of FORMATS) {
            const bytes = await bytesOf(member, reportId, { format, params })
            expect(new TextDecoder().decode(bytes)).not.toContain('ecret')
        }
        // The person who sees the row gets the error
        expect(await refusalOf(guest, bodyOf(reportId, { format: 'xlsx', params }))).toMatchObject({
            status: 422,
            body: { error: { code: 'amount_too_large' } },
        })
    })
})

describe('a file with a pivot, a statement, child rows or a link to another report', () => {
    const amount = { id: 'amount', path: [{ field: 'amount' }], aggregate: 'sum' }
    const byTeam = (rest: object) => ({
        version: 4,
        source: 'widgets.orders',
        columns: [{ id: 'team', path: [{ link: 'team' }] }, amount],
        groups: [{ id: 'byTeam', col: 'team' }],
        ...rest,
    })
    /** The whole file of each person. */
    const filesOf = async (spec: object) => {
        const { admin, member, guest, addReport } = world
        const reportId = await addReport(admin, spec, { published: true })
        await insert(admin, 'core/report_shares', {
            id: newId(),
            report: reportId,
            user: guest.id,
            role: 'viewer',
        })
        const textOf = async (who: Who) => new TextDecoder().decode(await bytesOf(who, reportId))
        const files = { admin: '', member: '', guest: '' }
        files.admin = await textOf(admin)
        files.member = await textOf(member)
        files.guest = await textOf(guest)
        return files
    }

    test('the columns of a pivot are those of the orders that the reader sees', async () => {
        const files = await filesOf(
            byTeam({ pivot: { path: [{ field: 'title' }], cell: 'amount' } })
        )
        const headings = (text: string) =>
            ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma', 'Zeta'].filter(title =>
                text.split('\r\n')[0]?.includes(title)
            )
        expect(headings(files.admin)).toEqual(['Alpha', 'Beta', 'Epsilon'])
        expect(headings(files.member)).toEqual(['Alpha', 'Beta', 'Delta'])
        expect(headings(files.guest)).toEqual(['Gamma', 'Zeta'])
    })

    test('the lines of a statement have the amounts of the reader', async () => {
        const twice = { op: 'add', args: [{ subtotal: 'blue' }, { subtotal: 'blue' }] }
        const files = await filesOf(
            byTeam({
                layout: [
                    { section: 'blue', title: 'Blue', key: world.teams.blue },
                    { row: 'twice', label: 'Twice', formula: twice },
                ],
            })
        )
        const amountOf = (text: string) => /^Twice,(.*)$/m.exec(text)?.[1]?.trim()
        expect(amountOf(files.admin)).toBe('4.00')
        expect(amountOf(files.member)).toBe('4.80')
        // The guest has an order of this team and cannot see the team, so the order has no team
        expect(amountOf(files.guest)).toBe('0.00')
    })

    test('the child rows are those that the reader sees', async () => {
        const files = await filesOf({
            version: 4,
            source: 'widgets.teams',
            noTotal: true,
            columns: [
                { id: 'name', path: [{ field: 'name' }] },
                { id: 'order', path: [{ link: 'orders', mode: 'nest' }, { field: 'title' }] },
            ],
            sort: [{ col: 'name' }],
        })
        const orders = (text: string) =>
            text.match(/Alpha|Beta|Delta|Epsilon|Gamma|Zeta/g)?.map(String)
        expect(orders(files.admin)).toEqual(['Beta', 'Alpha', 'Epsilon'])
        expect(orders(files.member)).toEqual(['Beta', 'Delta', 'Alpha'])
        expect(orders(files.guest)).toEqual(['Gamma'])
    })

    test('a figure that opens another report is the figure alone', async () => {
        const drill = {
            report: 'widgets.of_team',
            levels: { byTeam: { team: { groupKey: 'byTeam' } } },
        }
        const [team] = byTeam({}).columns
        const files = await filesOf(byTeam({ columns: [team, { ...amount, drill }] }))
        expect(files).toEqual(await filesOf(byTeam({})))
        expect(files.member).toContain('2.40')
        expect(files.member).not.toContain(world.teams.blue)
    })
})

describe('the file', () => {
    const typeOf = {
        csv: 'text/csv; charset=utf-8',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        pdf: 'application/pdf',
    }

    test.each(FORMATS)('of the format %s has its name, its type and its start', async format => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders(), { title: 'Orders “Süd”' })
        const { status, headers, ...answer } = await ask(member, bodyOf(reportId, { format })).then(
            async response => ({
                status: response.status,
                headers: response.headers,
                bytes: new Uint8Array(await response.arrayBuffer()),
            })
        )
        expect(status).toBe(200)
        expect(headers.get('content-type')).toBe(typeOf[format])
        expect(headers.get('content-disposition')).toBe(
            `attachment; filename="orders-s_d-2026-12-25.${format}"; filename*=UTF-8''orders-s%C3%BCd-2026-12-25.${format}`
        )
        expect(headers.get('cache-control')).toBe('no-store')
        expect(headers.get('access-control-expose-headers')).toBe('Content-Disposition')
        const start = { csv: '\ufeffTitle,', xlsx: 'PK', pdf: '%PDF-' }[format]
        const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
        expect(decoder.decode(answer.bytes.subarray(0, 100)).startsWith(start)).toBe(true)
    })

    test('has the columns, the sort and the amounts that the reader sees', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders())
        const display = {
            divideBy1000: false,
            withoutCents: false,
            negative: 'minus',
            negativeRed: false,
            hidden: ['team'],
        }
        const options = { today: '2026-12-25', sort: [{ col: 'amount', dir: 'desc' }], display }
        expect(await linesOfCsv(member, reportId, { options })).toEqual([
            'Beta,2.00',
            'Alpha,1.00',
            'Delta,0.40',
            'Total,3.40',
        ])
    })

    test('has each group open, whatever the reader folded', async () => {
        const { member, addReport } = world
        const [title, team, amount] = plainOrders().columns
        const spec = plainOrders('widgets.orders', {
            columns: [team, title, amount],
            groups: [{ id: 'byTeam', col: 'team', subtotals: true }],
        })
        const reportId = await addReport(member, spec)
        const options = { today: '2026-12-25', expand: [], expandAll: false }
        const lines = await linesOfCsv(member, reportId, { options })
        expect(lines.join('\n')).toContain('Delta')
        expect(lines).toHaveLength(8)
    })

    test('of a report with no rows has the headings alone', async () => {
        const { member, addReport } = world
        const nothing = { op: 'eq', args: [{ path: [{ field: 'title' }] }, { value: 'x' }] }
        const reportId = await addReport(member, plainOrders('widgets.orders', { filter: nothing }))
        expect(await linesOfCsv(member, reportId)).toEqual([])
    })
})

describe('the request of a file', () => {
    const problem = (path: string) => ({ problems: { [path]: { code: 'invalid' } } })

    test.each<[string, object, object]>([
        ['has a draft', { spec: ORDERS }, problem('spec')],
        ['has no report', { reportId: undefined }, problem('reportId')],
        [
            'has another format',
            { format: 'docx' },
            { problems: { format: { message: 'The format is not pdf, xlsx or csv.' } } },
        ],
        ['has a page', { options: { today: '2026-12-25', limit: 5 } }, problem('options.limit')],
        ['has no day', { options: {} }, problem('options.today')],
        ['has long words for the zone', { zoneWords: 'x'.repeat(101) }, problem('zoneWords')],
        ['has a query with a number', { query: { a: 1 } }, problem('query.a')],
    ])('is refused when it %s', async (_name, rest, wanted) => {
        const answer = await refusalOf(world.member, bodyOf('r', rest))
        expect(answer.status, answer.text).toBe(400)
        expect(answer.body).toMatchObject(wanted)
    })

    test('is refused when it is no JSON, and when it is too large', async () => {
        expect((await refusalOf(world.member, '{')).status).toBe(400)
        const large = bodyOf('r', { params: { teams: 'x'.repeat(1024 * 1024) } })
        expect(await refusalOf(world.member, large)).toMatchObject({
            status: 413,
            body: { error: { message: 'The request is too large.' } },
        })
    })
})

describe('what stops a file', () => {
    test('a CSV has each row, and a PDF and an Excel sheet refuse more than they hold', async () => {
        const { clients, addReport } = world
        const busy = await clients.signIn('member')
        const add = (title: string) =>
            insert(busy, 'widgets/orders', {
                ...{ id: newId(), owner: busy.id, open: false },
                ...{ title, amount: 1 },
            })
        for (const title of ['P', 'Q', 'R', 'S', 'T']) await add(title)
        const reportId = await addReport(busy, plainOrders())
        // The two open orders, these five and the total
        expect(await linesOfCsv(busy, reportId)).toHaveLength(8)
        expect(await refusalOf(busy, bodyOf(reportId, { format: 'pdf' }))).toMatchObject({
            status: 422,
            body: {
                error: {
                    code: 'too_many_rows',
                    message:
                        'This report has more than 10,000 rows. Narrow the period or download CSV.',
                },
            },
        })
        await add('U')
        expect(await linesOfCsv(busy, reportId)).toHaveLength(9)
        expect(await refusalOf(busy, bodyOf(reportId, { format: 'xlsx' }))).toMatchObject({
            status: 422,
            body: {
                error: {
                    message:
                        'This report has more than 1,000,000 rows, too many for an Excel sheet. Download CSV.',
                },
            },
        })
    })

    test('a report that does not fit in the memory is refused before its file starts', async () => {
        const { clients, addReport } = world
        const busy = await clients.signIn('member')
        await insert(busy, 'widgets/orders', {
            ...{ id: newId(), owner: busy.id, open: false },
            ...{ title: 'x'.repeat(MOST_BYTES), amount: 1 },
        })
        const [title, , amount] = plainOrders().columns
        const reportId = await addReport(busy, {
            ...plainOrders('widgets.orders', { columns: [title, amount] }),
            groups: [{ id: 'byTitle', col: 'title' }],
        })
        for (const [format, message] of [
            ['csv', 'This report is too large to export. Choose a shorter period.'],
            ['pdf', 'This report is too large for a PDF. Choose a shorter period or download CSV.'],
        ]) {
            expect(await refusalOf(busy, bodyOf(reportId, { format }))).toMatchObject({
                status: 422,
                body: { error: { code: 'too_large', message } },
            })
        }
    })

    test('an export past its time is 408', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders('widgets.slow'))
        expect(await refusalOf(member, bodyOf(reportId, { zoneWords: SHORT }))).toMatchObject({
            status: 408,
            body: { error: { code: 'timeout', message: 'The report took too long to export.' } },
        })
    })

    test('an error of a package says nothing to the reader, and the log has it', async () => {
        const { member, addReport, logs } = world
        const reportId = await addReport(member, plainOrders('widgets.faulty'))
        const answer = await refusalOf(member, bodyOf(reportId))
        expect(answer).toMatchObject({
            status: 500,
            body: { error: { code: 'server_error', message: 'Could not create the file.' } },
        })
        expect(answer.text).not.toContain('secret')
        expect(linesOf(logs, 'reports.export', 'secret of the package')).not.toEqual([])
    })

    test('the end of the memory is a failure and no file', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders('widgets.hungry'))
        const answer = await refusalOf(member, bodyOf(reportId))
        // `routes.test.ts` has the same for a run
        expect(answer).toMatchObject({ status: 500, body: { error: { code: 'out_of_memory' } } })
        expect(answer.text).not.toContain('Title')
    })

    // A PDF has all its rows before its first bytes
    test.each([
        'csv',
        'xlsx',
    ])('an error after the first bytes breaks the stream of a %s file, and no file is cut short', async format => {
        const { clients, addReport, logs } = world
        const broken = () => linesOf(logs, 'reports.export', 'the read broke').length
        const before = broken()
        const reader = await clients.signIn('guest')
        // Two batches of two rows, and then the total
        for (const amount of [1, 2, 3, BROKEN - 6]) {
            await insert(reader, 'widgets/orders', {
                ...{ id: newId(), owner: reader.id, open: false },
                ...{ title: 'C', amount },
            })
        }
        const reportId = await addReport(reader, plainOrders())
        const answer = await ask(reader, bodyOf(reportId, { format }))
        expect(answer.status).toBe(200)
        await expect(answer.arrayBuffer()).rejects.toThrow()
        expect(broken()).toBeGreaterThan(before)
    })
})

describe('the audit log', () => {
    const entriesOf = async (reportId: string) => {
        const { rows } = await world.probe({
            op: 'find',
            collection: 'core/audit_logs',
            where: { resource_id: { _eq: reportId }, verb: { _eq: 'report.export' } },
        })
        return rows as Record<string, unknown>[]
    }

    test('has one entry for each file, with the number of its rows', async () => {
        const { member, guest, addReport } = world
        const reportId = await addReport(guest, plainOrders(), { published: true })
        for (const format of FORMATS) await bytesOf(member, reportId, { format })
        const entries = await entriesOf(reportId)
        expect(entries).toHaveLength(3)
        expect(entries.map(({ metadata }) => metadata)).toEqual(
            expect.arrayContaining(FORMATS.map(format => ({ format, rows: 4 })))
        )
        for (const entry of entries) {
            expect(entry).toMatchObject({
                actor: member.id,
                resource_type: REPORTS,
                resource_label: 'Orders',
            })
        }
    })

    // Each manager reads the log, and a manager cannot read the draft of another person
    test('the entry of a draft has no title', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders())
        await bytesOf(member, reportId)
        expect(await entriesOf(reportId)).toEqual([
            expect.objectContaining({ actor: member.id, resource_label: null }),
        ])
    })

    test('the entry says that an API token or an administrator made the file', async () => {
        const { owner, server, addReport } = world
        const viasOf = async (who: Who) => {
            const reportId = await addReport(owner, plainOrders(), { published: true })
            await bytesOf(who, reportId)
            return (await entriesOf(reportId)).map(({ via }) => via)
        }
        const tokenOf = await apiTokens(server)
        expect(await viasOf(await tokenOf(['read', 'write']))).toEqual(['api_token'])
        expect(await viasOf(await asImpersonator(server))).toEqual(['impersonation'])
        expect(await viasOf(owner)).toEqual([null])
    })

    test('has none for a refused file', async () => {
        const { admin, member, guest, addReport } = world
        const reportId = await addReport(admin, plainOrders('widgets.staff'), { published: true })
        await refusalOf(admin, bodyOf(reportId))
        await refusalOf(guest, bodyOf(reportId))
        await refusalOf(member, bodyOf(reportId, { format: 'docx' }))
        expect(await entriesOf(reportId)).toEqual([])
    })

    test('nobody gets a file that it cannot take', async () => {
        const { member, addReport } = world
        const reportId = await addReport(member, plainOrders())
        for (const format of FORMATS) {
            const answer = await refusalOf(
                member,
                bodyOf(reportId, { format, zoneWords: NO_AUDIT })
            )
            expect(answer).toMatchObject({
                status: 500,
                body: { error: { message: 'Could not create the file.' } },
            })
        }
        expect(await entriesOf(reportId)).toEqual([])
    })
})
