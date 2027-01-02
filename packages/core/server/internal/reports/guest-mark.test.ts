// The field `guest_package` of the stored reports after a start: the check of the reports computes it again. A row can be
// from before the field, and the packages can give other reports than at the save of a row.
import { newId, type Row } from '@ferrobase/client'
import { insert, rows, type SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { shippedReports } from '../../../../../tests/fixtures/packages/salesstub/server/shipped'
import { type BuildServer, startBuildServer } from './testing/build-server'

// A shipped report that cannot run: the package does not ship it, and a row of it is there from before
const REFUSED_SPEC = {
    version: 4,
    source: 'salesstub.sales',
    columns: [{ id: 'x', path: [{ field: 'nope' }] }],
}
const REFUSED = `
provideShippedReport({
    key: 'salesstub.refused', title: 'Refused', revision: 1, spec: ${JSON.stringify(REFUSED_SPEC)},
})
`

interface Stored {
    id: string
    owner: string
    title: string
    spec: Record<string, unknown>
    broken: unknown
    shipped_key: string
    guest_package: string | null
    _version: number
}

let world: BuildServer
let owner: SignedInClient
let guest: SignedInClient

const probe = (op: string, args?: object) => world.probe(owner, op, args)

async function stored(): Promise<Stored[]> {
    const found: Stored[] = await probe('find', { where: { shipped_key: { _neq: '' } } })
    return found
}

async function one(key: string): Promise<Stored> {
    const found = (await stored()).find(report => report.shipped_key === key)
    if (!found) throw new Error(`no report ${key}`)
    return found
}

/** Runs the check of the stored reports again, as at a start with another build. */
async function check() {
    await probe('reset')
    await settleJobs(world.server)
}

/** Server code writes the field as `mark`, as an old database or an old build left it. */
async function withMark(mark: string, write: () => Promise<unknown>) {
    await probe('kv', { id: 'probe.mark', value: mark })
    await write()
    await probe('kv', { id: 'probe.mark', value: null })
}

const addRow = async (mark: string, record: Row) => {
    const id = newId()
    const values = { id, owner: owner.id, published: true, ...record }
    await withMark(mark, () => probe('create', { record: values }))
    return id
}

const row = async (id: string) => {
    const found: Stored[] = await probe('find', { where: { id: { _eq: id } } })
    return found[0]
}

const guestKeys = async () =>
    (await rows(guest, 'core/reports')).map(report => String(report.shipped_key)).sort()

const shippedForGuests = shippedReports
    .filter(report => !report.unpublished)
    .map(({ key }) => key)
    .sort()

beforeAll(async () => {
    world = await startBuildServer({ fixture: 'salesstub', env: 'test', packageCode: REFUSED })
    owner = await world.clients.signIn('owner')
    guest = await world.clients.signIn('guest')
    const level = { id: newId(), user: guest.id, pkg: 'salesstub', access: 'full' }
    await insert(owner, 'core/org_pkg_access', level)
    await check()
})

afterAll(async () => {
    await world?.stop()
})

describe('the check of the stored reports', () => {
    test('gives the mark to a report that was stored before the field', async () => {
        for (const { id, broken } of await stored()) {
            await withMark('none', () => probe('update', { id, set: { broken } }))
        }
        expect(await guestKeys()).toEqual([])
        await check()
        expect(await guestKeys()).toEqual(shippedForGuests)
    })

    test.each([
        ['that the package no longer ships', 'salesstub.withdrawn', 'salesstub.sales'],
        ['of a package that is gone', 'left.costs', 'left.entries'],
    ])('takes the mark from a report %s', async (_, key, source) => {
        const pkg = key.split('.')[0] ?? ''
        const spec = { version: 4, source, columns: [{ id: 'a', path: [{ field: 'amount' }] }] }
        const id = await addRow(pkg, { title: 'Old', spec, shipped_key: key })
        expect((await row(id))?.guest_package).toBe(pkg)
        await check()
        expect((await row(id))?.guest_package ?? null).toBeNull()
    })

    test('takes the mark from a report whose definition changed with the same revision', async () => {
        const { id, spec } = await one('salesstub.team_totals')
        const set = { spec: { ...spec, emptyText: 'Nothing' } }
        await withMark('salesstub', () => probe('update', { id, set }))
        expect((await row(id))?.guest_package).toBe('salesstub')
        await check()
        expect((await row(id))?.guest_package ?? null).toBeNull()
    })

    test('writes nothing when no mark differs', async () => {
        await check()
        const versions = async () => (await stored()).map(({ id, _version }) => [id, _version])
        const before = await versions()
        await check()
        expect(await versions()).toEqual(before)
    })
})

test('a guest sees the mark of a broken shipped report, and gets no row', async () => {
    const id = await addRow('salesstub', {
        title: 'Refused',
        spec: REFUSED_SPEC,
        shipped_key: 'salesstub.refused',
    })
    await check()
    const seen = (await rows(guest, 'core/reports')).find(report => report.id === id)
    expect(seen?.broken).toBeTruthy()
    const answer = await guest.fetch('/api/salesstub/reports/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reportId: id }),
    })
    const body = (await answer.json()) as { rows?: unknown; error?: { code: string } }
    expect(answer.ok).toBe(false)
    expect(body.rows).toBeUndefined()
    expect(body.error?.code).not.toBe('no_access')
})
