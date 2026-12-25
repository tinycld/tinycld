// The mark `broken` of a saved report, on a real server: the build job and the route `validate`.
import { newId } from '@ferrobase/client'
import type { SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type BuildServer, startBuildServer } from './testing/build-server'

const SOUND = {
    version: 4,
    source: 'salesstub.sales',
    columns: [{ id: 'amount', path: [{ field: 'amount' }] }],
}
const GONE = { version: 4, source: 'salesstub.gone', columns: SOUND.columns }

interface Stored {
    id: string
    title: string
    broken: unknown
    updated: number
}

interface Validated {
    checked: number
    broken: { id: string; title: string; problems: Record<string, { code: string }> }[]
    next?: string
}

let world: BuildServer
let owner: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    world = await startBuildServer({ env: 'test' })
    owner = await world.clients.signIn('owner')
    member = await world.clients.signIn('member')
})

afterAll(async () => {
    await world?.stop()
})

const probe = (op: string, args?: object) => world.probe(owner, op, args)

async function create(by: SignedInClient, title: string, spec: object) {
    const id = newId()
    await probe('create', { record: { id, owner: by.id, title, spec } })
    return id
}

async function allReports(): Promise<Stored[]> {
    const found: Stored[] = await probe('all')
    return found
}

async function one(id: string) {
    const found = (await allReports()).find(report => report.id === id)
    if (!found) throw new Error(`no report ${id}`)
    return found
}

async function build(expected?: string) {
    await probe('reset')
    await settleJobs(world.server, { expected })
}

async function validate(after?: string) {
    const answer = await owner.fetch('/api/core/reports/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ after }),
    })
    expect(answer.status).toBe(200)
    const body: Validated = await answer.json()
    return body
}

/** Each call of the route until it has no `next`. */
async function validateAll() {
    const calls = [await validate()]
    for (let next = calls[0].next; next; next = calls[calls.length - 1].next) {
        calls.push(await validate(next))
    }
    return calls
}

test('a report whose source is gone gets the mark, and loses it when it is sound', async () => {
    const gone = await create(member, 'Gone', GONE)
    const sound = await create(member, 'Sound', SOUND)
    const before = await one(gone)
    await build()
    expect((await one(gone)).broken).toMatchObject({
        status: 422,
        problems: { source: { code: 'unknown_source' } },
    })
    expect((await one(gone)).updated).toBe(before.updated)
    expect((await one(sound)).broken).toBeNull()

    // Server code keeps the mark, so only the check takes it away
    await probe('update', { id: gone, set: { spec: SOUND } })
    expect((await one(gone)).broken).not.toBeNull()
    await build()
    expect((await one(gone)).broken).toBeNull()
})

test('only an owner or an admin asks for the check', async () => {
    const answer = await member.fetch('/api/core/reports/validate', { method: 'POST', body: '{}' })
    expect(answer.status).toBe(403)
    const bad = await owner.fetch('/api/core/reports/validate', { method: 'POST', body: '[' })
    expect(bad.status).toBe(400)
})

test('the route gives each broken report with its problems, and writes the marks', async () => {
    const id = await create(member, 'New and gone', GONE)
    const total = (await allReports()).length
    // One report for each call
    await probe('kv', { id: 'probe.part', value: 0 })
    const calls = await validateAll()
    await probe('kv', { id: 'probe.part', value: null })
    expect(calls.length).toBeGreaterThan(total - 1)
    expect(calls.reduce((sum, call) => sum + call.checked, 0)).toBe(total)
    expect(calls.flatMap(call => call.broken)).toEqual([
        { id, title: 'New and gone', problems: { source: expect.any(Object) } },
    ])
    expect((await one(id)).broken).not.toBeNull()
})

test('a job that is cut goes on in parts, and leaves no report out', async () => {
    const ids: string[] = []
    for (const title of ['First', 'Second', 'Cut here', 'Fourth', 'Fifth']) {
        ids.push(await create(member, title, GONE))
    }
    await probe('kv', { id: 'probe.part', value: 0 })
    await probe('kv', { id: 'probe.cut', value: 'Cut here' })
    await probe('reset')
    await world.server.jobs.idle()
    const marks = async () => Promise.all(ids.map(async id => (await one(id)).broken !== null))
    expect(await marks()).toEqual([true, true, false, false, false])
    expect(await probe('hash')).toBeNull()

    await probe('kv', { id: 'probe.cut', value: null })
    await settleJobs(world.server, { expected: 'cut here' })
    await probe('kv', { id: 'probe.part', value: null })
    expect(await marks()).toEqual([true, true, true, true, true])
    expect(await probe('hash')).toEqual(expect.any(String))
    // At least one part for each of these reports
    expect(await probe('parts')).toBeGreaterThanOrEqual(ids.length)
})

test('a job does nothing while another one does the same work', async () => {
    const hash: string = await probe('hash')
    const id = await create(member, 'Held', GONE)
    await probe('kv', { id: 'reports.build', value: null })
    await probe('kv', { id: 'reports.building', value: `${hash}.another-job` })
    await probe('ensure')
    await settleJobs(world.server)
    expect((await one(id)).broken).toBeNull()

    // The work of other server code holds nothing back
    await probe('kv', { id: 'reports.building', value: 'old-code.another-job' })
    await probe('ensure')
    await settleJobs(world.server)
    expect((await one(id)).broken).not.toBeNull()
})

// 150 definitions of about 115 KiB are 17 MiB, more than the memory of a call, also without what the many small objects
// of each one take. This test takes some seconds: it writes them
test('many large reports of two users are checked, one definition at a time', async () => {
    const before = (await allReports()).length
    for (const user of [owner, member]) {
        for (let page = 0; page < 5; page++) {
            await probe('many', { owner: user.id, count: 15, size: 90_000 })
        }
    }
    await build()
    const found = await allReports()
    expect(found).toHaveLength(before + 150)
    expect(found.filter(report => report.title === 'Large' && !report.broken)).toEqual([])
    const calls = await validateAll()
    // A call lists at most 100 broken reports
    expect(calls.length).toBeGreaterThan(1)
    expect(Math.max(...calls.map(call => call.broken.length))).toBeLessThanOrEqual(100)
    expect(calls.reduce((sum, call) => sum + call.checked, 0)).toBe(found.length)
})
