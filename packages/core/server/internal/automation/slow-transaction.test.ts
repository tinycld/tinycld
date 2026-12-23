// A transaction that the server ends after its 1 s, and a rule whose run it can never write. `dispatch-parts.test.ts` has
// the order, the stop and the time of the rules of a person.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

// While the test says so, each run has 12 ms of work in a hook. So 100 runs take more than the 1 s of a transaction on
// each machine. The work stops after that refusal: the time of a smaller part must not depend on the machine.
const PROBE = `
import { db, hooks, kv, reject, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

const text = { type: 'text' }

hooks.before('core/rule_runs', 'create', async ({ record, db }) => {
    const { name } = await db.get('core/rules', record.rule)
    // The run with an error has no plan
    if (name === 'stuck' && record.run_plan) throw reject('stuck', 'This run cannot be written.')
    if (!(await kv.get('runs are slow'))) return
    const end = Date.now() + 12
    while (Date.now() < end) {}
})

provideAutomation(
    'gadgets',
    {
        triggers: [{ id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: ['name', 'user'] }],
        actions: [{ id: 'note', label: 'A note', kind: 'native', params: [{ key: 'text', type: 'text' }] }],
    },
    {
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': { fields: { name: text, user: { type: 'relation', target: 'users' } } },
            users: { fields: { name: text } },
        },
        triggers: {
            'label-added': {
                // Each attempt of a job asks it one time
                async owners({ user }) {
                    await kv.set('attempts ' + user, ((await kv.get('attempts ' + user)) ?? 0) + 1)
                    return [user]
                },
            },
        },
        actions: {
            note: {
                async run({ params, owner }) {
                    const key = 'notes ' + owner.id
                    await kv.set(key, [...((await kv.get(key)) ?? []), params.text])
                },
            },
        },
    }
)

rpc.define('core.probeGet', ({ key }) => kv.get(key))
rpc.define('core.probeSlow', ({ isSlow }) => kv.set('runs are slow', isSlow))
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

type Run = Row & { rule: string }

/** Moves the clock over the wait of each new attempt, until no run is missing and each has its end. */
async function finished(client: SignedInClient, count: number) {
    const read = async () => (await rows(client, 'core/rule_runs')) as Run[]
    const isWhole = (runs: Run[]) =>
        runs.length >= count && runs.every(({ finished_at }) => finished_at !== null)
    let runs = await read()
    // Each of three jobs at most can need all its attempts
    for (let job = 0; job < 3; job++) {
        for (const wait of [10_000, 20_000, 40_000, 80_000]) {
            if (isWhole(runs)) return runs
            await server.clock.advance(wait)
            await server.jobs.idle()
            runs = await read()
        }
    }
    return runs
}

/** Rules in this order. The action of each one notes its name. */
async function addRules(client: SignedInClient, given: readonly string[]) {
    const made = given.map((name, position) => ({
        id: newId(),
        name,
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'gadgets:label-added',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'gadgets:note', params: { text: name } }],
        position,
    }))
    await Promise.all(made.map(row => insert(client, 'core/rules', row)))
    return made.map(({ id }) => id)
}

async function addLabel(client: SignedInClient) {
    const row = { id: newId(), name: 'a label', color: 'red', scope: 'personal', user: client.id }
    await insert(client, 'core/labels', row)
    await server.hooks.settled()
    await server.jobs.idle()
}
const notesOf = (client: SignedInClient) =>
    client.connection.call('core.probeGet', { key: `notes ${client.id}` })

const names = (count: number) =>
    Array.from({ length: count }, (_, index) => `rule ${String(index).padStart(3, '0')}`)

test('an event whose runs do not fit in 1 s has each run and each action one time', async () => {
    const member = await clients.signIn('member')
    const texts = names(100)
    const ids = await addRules(member, texts)
    await member.connection.call('core.probeSlow', { isSlow: true })
    await addLabel(member)
    // The server refused the transaction of the first attempt
    expect(await rows(member, 'core/rule_runs')).toEqual([])
    await member.connection.call('core.probeSlow', { isSlow: false })

    const runs = await finished(member, texts.length)
    expect(runs.map(({ rule }) => rule).sort()).toEqual(ids.toSorted())
    const done = { matched: true, error: null, results: [{ ref: 'gadgets:note', status: 'ok' }] }
    for (const run of runs) expect(run).toMatchObject(done)
    // The refused attempt with all the rules, and then parts of 25 or less
    const attempts = await member.connection.call('core.probeGet', { key: `attempts ${member.id}` })
    expect(attempts).toBeGreaterThanOrEqual(5)
    // In the order of the rules, as with one transaction
    expect(await notesOf(member)).toEqual(texts)
})

test('a run that the server can never write is in the history as an error', async () => {
    const member = await clients.signIn('member')
    await addRules(member, ['rule 000', 'stuck', 'rule 002'])
    await addLabel(member)
    const runs = await finished(member, 3)
    const rules = await rows(member, 'core/rules')
    const byName = (name: string) => rules.find(rule => rule.name === name)
    const runOf = (name: string) => runs.filter(({ rule }) => rule === byName(name)?.id)
    expect(runs).toHaveLength(3)
    expect(runOf('stuck')).toMatchObject([
        { matched: false, error: 'The server could not finish this rule in time.', results: [] },
    ])
    expect(byName('stuck')).toMatchObject({ enabled: true, failed_runs: 1 })
    for (const name of ['rule 000', 'rule 002']) {
        expect(runOf(name)).toMatchObject([{ matched: true, error: null }])
        expect(byName(name)).toMatchObject({ failed_runs: 0 })
    }
    expect(await notesOf(member)).toEqual(['rule 000', 'rule 002'])
})
