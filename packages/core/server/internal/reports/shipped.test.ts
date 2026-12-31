// The reports that packages ship, on a real server: when they come, who owns them, and what a new revision changes.
import { newId } from '@ferrobase/client'
import {
    denied,
    remove,
    type SignedInClient,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { linesOf } from '@tinycld/core/server/internal/server-log'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { shippedReports } from '../../../../../tests/fixtures/packages/salesstub/server/shipped'
import { type BuildServer, startBuildServer } from './testing/build-server'

// Two shipped reports that no server can save
const REFUSED = `
provideShippedReport({
    key: 'salesstub.refused',
    title: 'Refused',
    revision: 1,
    spec: { version: 4, source: 'salesstub.sales', columns: [{ id: 'x', path: [{ field: 'nope' }] }] },
})
provideShippedReport({
    key: 'salesstub.long_title',
    title: 'a'.repeat(201),
    revision: 1,
    spec: { version: 4, source: 'salesstub.sales', columns: [{ id: 'amount', path: [{ field: 'amount' }] }] },
})
`

const UNPUBLISHED = shippedReports.filter(report => report.unpublished).map(({ key }) => key)

interface Stored {
    id: string
    owner: string
    title: string
    description: string
    spec: unknown
    source: string
    published: boolean
    published_by: string | null
    shipped_key: string
    shipped_revision: number
    broken: unknown
}

let world: BuildServer
let member: SignedInClient
let admin: SignedInClient
let owner: SignedInClient

beforeAll(async () => {
    world = await startBuildServer({
        fixture: 'salesstub',
        env: 'firstrun',
        packageCode: REFUSED,
    })
    member = await world.clients.signIn('member')
})

afterAll(async () => {
    await world?.stop()
})

const probe = (op: string, args?: object) => world.probe(member, op, args)

async function shipped(): Promise<Stored[]> {
    const found: Stored[] = await probe('find', { where: { shipped_key: { _neq: '' } } })
    return found
}

async function one(key: string): Promise<Stored> {
    const found = (await shipped()).find(report => report.shipped_key === key)
    if (!found) throw new Error(`no report ${key}`)
    return found
}

/** Runs the build again, as after a change of the server code. */
async function build() {
    await probe('reset')
    await settleJobs(world.server)
}

/** A read of a route of the reports, which starts the work when the hook of the build could not do it. */
async function read(client: SignedInClient) {
    const answer = await client.fetch('/api/core/reports/sources')
    expect(answer.status).toBe(200)
    await settleJobs(world.server)
}

test('with no owner and no admin nothing ships, and the next read tries again', async () => {
    await read(member)
    expect(await shipped()).toEqual([])
    expect(await probe('hash')).toBeNull()
})

test('each report ships one time, for the oldest owner before an admin', async () => {
    admin = await world.clients.signIn('admin')
    owner = await world.clients.signIn('owner')
    await read(member)
    const found = await shipped()
    expect(found.map(report => report.shipped_key).sort()).toEqual(
        shippedReports.map(({ key }) => key).sort()
    )
    expect(found.filter(report => report.owner !== owner.id)).toEqual([])
    const drafts = found.filter(report => !report.published).map(report => report.shipped_key)
    expect(drafts.sort()).toEqual([...UNPUBLISHED].sort())
    for (const report of found) {
        expect(report.published_by).toBe(report.published ? owner.id : null)
    }
    const totals = await one('salesstub.team_totals')
    expect(totals).toMatchObject({
        title: 'Stub team totals',
        shipped_revision: 3,
        source: 'salesstub.sales',
        broken: null,
    })
    expect(await probe('hash')).toEqual(expect.any(String))
})

test('a report that no server can save is left out with one line, and the others ship', () => {
    for (const key of ['salesstub.refused', 'salesstub.long_title']) {
        expect(linesOf(world.logs, 'a shipped report is not shipped', key)).not.toEqual([])
    }
})

test('two calls of the sources at one time ship each report one time', async () => {
    for (const report of await shipped()) await probe('delete', { id: report.id })
    await probe('kv', { id: 'reports.build', value: null })
    await Promise.all(
        [owner, admin].map(async client => {
            const answer = await client.fetch('/api/core/reports/sources')
            expect(answer.status).toBe(200)
        })
    )
    await settleJobs(world.server)
    expect(await shipped()).toHaveLength(shippedReports.length)
})

describe('a report that a person changed', () => {
    const KEY = 'salesstub.calendar_year'

    async function change() {
        const { id, spec } = await one(KEY)
        const other = { ...(spec as object), emptyText: 'Changed by a person' }
        await probe('update', { id, set: { title: 'Mine now', spec: other, published: false } })
        return id
    }

    test('stays with the same revision', async () => {
        await change()
        await build()
        expect(await one(KEY)).toMatchObject({ title: 'Mine now', published: false })
    })

    test('gets the shipped title and definition with a higher one, and keeps the rest', async () => {
        const id = await change()
        await probe('share', {
            record: { id: newId(), report: id, user: admin.id, role: 'viewer' },
        })
        // A server write keeps `published_by`, so this one gives what the unpublish of a person gives
        const set = { shipped_revision: 0, owner: admin.id, published_by: null }
        await probe('update', { id, set })
        await build()
        const shippedSpec = shippedReports.find(report => report.key === KEY)?.spec
        expect(await one(KEY)).toMatchObject({
            id,
            title: 'Stub calendar year',
            spec: shippedSpec,
            shipped_revision: 1,
            owner: admin.id,
            published: false,
            published_by: null,
        })
        expect(await probe('shares', { id })).toHaveLength(1)
    })
})

test('a manager deletes a shipped report only when it is broken', async () => {
    const [sound, gone] = [await one('salesstub.by_time'), await one('salesstub.blank_bin')]
    // A package that is gone gives the key no more, and its source is gone too
    const columns = [{ id: 'name', path: [{ field: 'name' }] }]
    const spec = { version: 4, source: 'salesstub.gone', columns }
    await probe('update', { id: gone.id, set: { shipped_key: 'gone.report', spec } })
    await build()
    expect((await one('gone.report')).broken).toMatchObject({ status: 422 })
    // Not its owner, and no other manager
    expect(sound.owner).toBe(owner.id)
    for (const manager of [owner, admin]) {
        await expect(remove(manager, 'core/reports', sound.id)).rejects.toMatchObject({
            code: 'rejected',
            reason: 'shipped',
        })
    }
    await expect(remove(member, 'core/reports', gone.id)).rejects.toMatchObject(denied)
    await remove(owner, 'core/reports', gone.id)
    expect((await shipped()).map(report => report.id)).not.toContain(gone.id)
})

test('a manager who is not the owner changes and unpublishes a shipped report', async () => {
    const { id, owner: ownerId } = await one('salesstub.by_time')
    expect(ownerId).not.toBe(admin.id)
    await update(admin, 'core/reports', id, { title: 'Changed by a manager' })
    await update(admin, 'core/reports', id, { published: false })
    expect(await one('salesstub.by_time')).toMatchObject({
        title: 'Changed by a manager',
        published: false,
        published_by: null,
    })
    // It is a draft of its owner now
    const again = update(admin, 'core/reports', id, { published: true })
    await expect(again).rejects.toMatchObject(unseen)
})
