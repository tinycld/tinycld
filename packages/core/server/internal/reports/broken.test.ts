// The mark `broken` of a saved report, on a real server: the build job and the route `validate`.
import { newId } from '@ferrobase/client'
import type { SignedInClient } from '@tinycld/core/server/internal/schema-client'
import { linesOf } from '@tinycld/core/server/internal/server-log'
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
    world = await startBuildServer({ fixture: 'salesstub', env: 'test' })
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
    const draft = await create(member, 'Draft of a member', GONE)
    const own = await create(owner, 'Own and gone', GONE)
    const total = (await allReports()).length
    // One report for each call
    await probe('kv', { id: 'probe.part', value: 0 })
    const calls = await validateAll()
    await probe('kv', { id: 'probe.part', value: null })
    expect(calls.length).toBeGreaterThan(total - 1)
    expect(calls.reduce((sum, call) => sum + call.checked, 0)).toBe(total)
    // The owner who asks cannot read the draft of a member, so the answer gives only its id. A problem can quote a
    // definition
    expect(calls.flatMap(call => call.broken)).toStrictEqual([
        { id: draft },
        { id: own, title: 'Own and gone', problems: { source: expect.any(Object) } },
    ])
    expect((await one(draft)).broken).not.toBeNull()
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

// Else server code that comes back after a build of other code did not end would keep the marks of that build
test('a build that begins forgets the build before it', async () => {
    const id = await create(member, 'Cut again', GONE)
    await probe('kv', { id: 'reports.build', value: 'code-before' })
    await probe('kv', { id: 'probe.cut', value: 'Cut again' })
    await probe('ensure')
    await world.server.jobs.idle()
    expect(await probe('hash')).toBeNull()

    await probe('kv', { id: 'probe.cut', value: null })
    await settleJobs(world.server, { expected: 'cut here' })
    expect((await one(id)).broken).not.toBeNull()
    expect(await probe('hash')).toEqual(expect.any(String))
})

// A new build has a call of each open screen at the same time
test('many calls at one time give one job that does the work', async () => {
    await settleJobs(world.server)
    const before = Number(await probe('works'))
    await probe('kv', { id: 'reports.build', value: null })
    const open = () => owner.fetch('/api/core/reports/sources')
    const answers = await Promise.all(Array.from({ length: 30 }, open))
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200))
    await settleJobs(world.server)
    expect(Number(await probe('works')) - before).toBe(1)
    expect(await probe('hash')).toEqual(expect.any(String))
})

test('a job does nothing while another one does the same work', async () => {
    const hash: string = await probe('hash')
    const id = await create(member, 'Held', GONE)
    await probe('kv', { id: 'reports.build', value: null })
    await probe('kv', { id: `reports.building.${hash}`, value: 'another-job' })
    await probe('ensure')
    await settleJobs(world.server)
    expect((await one(id)).broken).toBeNull()

    // The work of other server code holds nothing back
    await probe('kv', { id: `reports.building.${hash}`, value: null })
    await probe('kv', { id: 'reports.building.old-code', value: 'another-job' })
    await probe('ensure')
    await settleJobs(world.server)
    expect((await one(id)).broken).not.toBeNull()
})

// Each large definition has a text of 90 KB and 3,000 small objects, and a call cannot hold all of them. The small ones make
// more than 100 broken reports, so `validate` needs two calls
test('many large reports of two users are checked, one definition at a time', async () => {
    await build()
    const before = (await allReports()).length
    for (const user of [owner, member]) {
        for (let page = 0; page < 7; page++) {
            // One transaction, which has 1 s: 15 of them needed more than 300 ms on a busy laptop
            const large = { title: 'Large', count: 3, size: 90_000, parts: 3000 }
            await probe('many', { owner: user.id, ...large })
        }
        await probe('many', { owner: user.id, title: 'Small', count: 35, size: 10, parts: 1 })
    }
    const where = { title: { _eq: 'Large' } }
    expect(await probe('hold', { where, count: 5 })).toBe(5)
    await expect(probe('hold', { where, count: 42 })).rejects.toThrow('could not answer')
    await build()
    const found = await allReports()
    expect(found).toHaveLength(before + 112)
    const isMade = ({ title }: Stored) => title === 'Large' || title === 'Small'
    expect(found.filter(report => isMade(report) && !report.broken)).toEqual([])
    const calls = await validateAll()
    // A call lists at most 100 broken reports
    expect(calls.length).toBeGreaterThan(1)
    expect(Math.max(...calls.map(call => call.broken.length))).toBeLessThanOrEqual(100)
    expect(calls.reduce((sum, call) => sum + call.checked, 0)).toBe(found.length)
})

/** A definition of 20 KB whose check the memory of a call cannot hold: the check makes one issue for each wrong item. */
const tooMany = (count: number) => ({
    version: 4,
    source: 'salesstub.sales',
    columns: Array.from({ length: count }, () => 1),
})

const skipped = (id: string) => linesOf(world.logs, 'a report is not checked', id)

test('a report whose check ends the memory of the call is skipped until it is saved again', async () => {
    // Almost all the parts that a definition can have
    const dies = await create(member, 'Dies', tooMany(9_900))
    const later = await create(member, 'Later', GONE)
    // The check goes by id, so the other report is behind the one that ends the call
    expect(later > dies).toBe(true)
    await build('out_of_memory')
    expect((await one(later)).broken).not.toBeNull()
    expect((await one(dies)).broken).toBeNull()
    expect(await probe('hash')).toEqual(expect.any(String))
    expect(skipped(dies)).toHaveLength(1)

    // The work is done, so the cron starts no new build
    await world.server.clock.advance(61_000)
    await settleJobs(world.server)
    expect(skipped(dies)).toHaveLength(1)

    // A save makes another version, which the route checks again. Its cursor then passes the report
    await probe('update', { id: dies, set: { spec: tooMany(9_901) } })
    await expect(validateAll()).rejects.toThrow()
    await validateAll()
    expect((await one(dies)).broken).toBeNull()

    await probe('update', { id: dies, set: { spec: GONE } })
    await build()
    expect((await one(dies)).broken).not.toBeNull()
    await probe('delete', { id: dies })
})
