import { newId, type Row } from '@ferrobase/client'
import {
    type Client,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const REPORTS = 'core/reports'
const SHARES = 'core/report_shares'
const MOST = 200

let server: TestServer
let clients: ReturnType<typeof testClients>
let author: SignedInClient
let reader: SignedInClient
/** One group more than a report can have shares. */
let groups: string[]

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    const boss = await clients.signIn('owner')
    author = await clients.signIn('member')
    reader = await clients.signIn('member')
    groups = Array.from({ length: MOST + 1 }, () => newId())
    for (const part of [groups.slice(0, 100), groups.slice(100)]) {
        await boss.connection.write(
            part.map(id => ({
                op: 'insert' as const,
                collection: 'user_groups',
                row: { id, name: `Group ${id}` },
            }))
        )
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const reportRow = (id: string) => ({
    id,
    owner: author.id,
    title: 'Sales',
    spec: { source: 'widgets.orders' },
})

const share = (report: string, target: Row) => ({ id: newId(), report, role: 'viewer', ...target })

const inserts = (collection: string, made: Row[]) =>
    made.map(row => ({ op: 'insert' as const, collection, row }))

const groupShares = (report: string, count: number) =>
    groups.slice(0, count).map(group_id => share(report, { group_id }))

/** A report and its shares in one write. */
async function makeShared(count: number) {
    const id = newId()
    const shares = groupShares(id, count)
    await author.connection.write(
        [...inserts(REPORTS, [reportRow(id)]), ...inserts(SHARES, shares)],
        { jsonFields: new Set(['spec']) }
    )
    return { id, shares }
}

const sharesOf = async (client: Client, report: string) =>
    (await rows(client, SHARES)).filter(row => row.report === report)

const tooMany = { code: 'rejected', reason: 'too_many_shares', field: 'report' }

describe('at most 200 shares for each report', () => {
    test('a report and its shares are one write, up to the limit', async () => {
        const { id } = await makeShared(MOST)
        expect(await sharesOf(author, id)).toHaveLength(MOST)
        await expect(makeShared(MOST + 1)).rejects.toMatchObject(tooMany)
    })

    test('the share after the last is refused, alone and with others in one write', async () => {
        const { id, shares } = await makeShared(MOST - 1)
        const added = [groups[MOST - 1], groups[MOST]].map(group_id => share(id, { group_id }))
        await expect(author.connection.write(inserts(SHARES, added))).rejects.toMatchObject(tooMany)
        expect(await sharesOf(author, id)).toHaveLength(MOST - 1)
        await insert(author, SHARES, share(id, { group_id: groups[MOST - 1] }))
        const last = share(id, { group_id: groups[MOST] })
        await expect(insert(author, SHARES, last)).rejects.toMatchObject(tooMany)
        // At the limit, the other changes still work
        await update(author, SHARES, String(shares[0]?.id), { role: 'editor' })
        expect(await sharesOf(author, id)).toHaveLength(MOST)
    })

    test('at the limit, one write removes a share and adds one, in each order', async () => {
        const { id, shares } = await makeShared(MOST)
        const deletion = (index: number) => ({
            op: 'delete' as const,
            collection: SHARES,
            id: String(shares[index]?.id),
        })
        const added = share(id, { group_id: groups[MOST] })
        await author.connection.write([deletion(0), ...inserts(SHARES, [added])])
        const other = share(id, { group_id: groups[0] })
        await author.connection.write([...inserts(SHARES, [other]), deletion(1)])
        expect(await sharesOf(author, id)).toHaveLength(MOST)
    })

    test('a full report does not stop a share of another one in the same write', async () => {
        const { id } = await makeShared(MOST)
        const free = await makeShared(0)
        const added = share(free.id, { user: reader.id })
        await insert(author, SHARES, added)
        const both = [
            share(free.id, { group_id: groups[0] }),
            share(id, { group_id: groups[MOST] }),
        ]
        await expect(author.connection.write(inserts(SHARES, both))).rejects.toMatchObject(tooMany)
        expect(await sharesOf(author, free.id)).toHaveLength(1)
    })

    // Ferrobase joins the changes of one record in a write, so the hook gets one change with an old record
    test('a share that is deleted and made again with its id counts for its new report', async () => {
        const { id } = await makeShared(MOST)
        const other = await makeShared(1)
        const moved = String(other.shares[0]?.id)
        const added = { ...share(id, { group_id: groups[MOST] }), id: moved }
        await expect(
            author.connection.write([
                { op: 'delete', collection: SHARES, id: moved },
                ...inserts(SHARES, [added]),
            ])
        ).rejects.toMatchObject(tooMany)
        expect(await sharesOf(author, id)).toHaveLength(MOST)
        expect(await sharesOf(author, other.id)).toHaveLength(1)
    })

    // One count takes at most 100 reports
    test('a full report is found after 100 others in one write', async () => {
        const { id } = await makeShared(MOST)
        const reports = Array.from({ length: 100 }, () => reportRow(newId()))
        await author.connection.write(inserts(REPORTS, reports), { jsonFields: new Set(['spec']) })
        const target = { group_id: groups[MOST] }
        const added = [...reports.map(report => share(report.id, target)), share(id, target)]
        await expect(author.connection.write(inserts(SHARES, added))).rejects.toMatchObject(tooMany)
        expect(await sharesOf(author, id)).toHaveLength(MOST)
    })
})

describe('a change of a share', () => {
    const readOnly = (field: string) => ({ code: 'rejected', reason: 'read_only', field })

    test('only its role changes', async () => {
        const { id, shares } = await makeShared(1)
        const other = await makeShared(0)
        const ofUser = await insert(author, SHARES, share(id, { user: reader.id }))
        const third = await clients.signIn('member')
        const changes: [string, string, Row][] = [
            [ofUser.id, 'report', { report: other.id }],
            [ofUser.id, 'user', { user: third.id }],
            [String(shares[0]?.id), 'group_id', { group_id: groups[5] }],
        ]
        for (const [shareId, field, set] of changes) {
            await expect(update(author, SHARES, shareId, set)).rejects.toMatchObject(
                readOnly(field)
            )
        }
        await update(author, SHARES, ofUser.id, { role: 'editor', user: reader.id })
        expect((await sharesOf(author, id)).find(row => row.id === ofUser.id)?.role).toBe('editor')
        await remove(author, SHARES, ofUser.id)
        expect(await sharesOf(reader, id)).toEqual([])
    })
})
