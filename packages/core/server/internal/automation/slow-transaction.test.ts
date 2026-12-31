// A transaction that the server ends after its 1 s, and a rule whose run it can never write. `dispatch-parts.test.ts` has
// the order, the stop and the time of the rules of a person.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { TOO_SLOW } from '@tinycld/core/server/internal/automation/runs'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// While the test says so, each run has 40 ms of work in a hook. So 30 runs take more than the 1 s of a transaction on each
// machine. The work stops after that refusal: the time of a smaller part must not depend on the machine.
const PROBE = `
import { db, hooks, kv, reject, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

const text = { type: 'text' }

hooks.before('core/rule_runs', 'create', async ({ record, db }) => {
    const { name } = await db.get('core/rules', record.rule)
    // The run with an error has no plan
    if (name === 'stuck' && record.run_plan) throw reject('stuck', 'This run cannot be written.')
    if (!(await kv.get('runs are slow'))) return
    const end = Date.now() + 40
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
                accepts({ name }) {
                    // The server ends the job after 1 s of JS with no wait
                    while (name === 'no end') {}
                    return true
                },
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

/** A server for the tests of one `describe`. It reads a limit at its start, so `env` is set for the start only. */
function useServer(env: Record<string, string> = {}) {
    beforeAll(async () => {
        for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
        app = makeScratchApp({})
        addPage(app)
        const entry = join(app.dir, 'packages/core/server/index.ts')
        writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
        writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
        try {
            server = await startWithJobs(() =>
                startServer({ app: app.dir, binary: app.binary, env: 'test' })
            )
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
    })

    afterAll(async () => {
        clients?.close()
        await server?.stop()
        app?.remove()
    })
}

const runsOf = async (client: SignedInClient) =>
    (await rows(client, 'core/rule_runs')) as (Row & { rule: string })[]

/** Rules in this order, in one write. The action of each one notes its name. */
async function addRules(client: SignedInClient, given: readonly string[], scope = 'personal') {
    const made = given.map((name, position) => ({
        id: newId(),
        name,
        scope,
        owner: client.id,
        trigger_ref: 'gadgets:label-added',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'gadgets:note', params: { text: name } }],
        position,
    }))
    await client.connection.write(
        made.map(row => ({ op: 'insert', collection: 'core/rules', row })),
        { jsonFields: new Set(['conditions', 'actions']) }
    )
    return made.map(({ id }) => id)
}

/** All labels in one write, so that one job has them. */
async function addLabels(client: SignedInClient, given: readonly string[]) {
    const values = { color: 'red', scope: 'personal', user: client.id }
    const made = given.map(name => ({ id: newId(), name, ...values }))
    await client.connection.write(
        made.map(row => ({ op: 'insert', collection: 'core/labels', row }))
    )
    return made.map(({ id }) => id)
}
const notesOf = (client: SignedInClient) =>
    client.connection.call('core.probeGet', { key: `notes ${client.id}` })

const names = (count: number) =>
    Array.from({ length: count }, (_, index) => `rule ${String(index).padStart(3, '0')}`)

describe('with 1 s for a transaction', () => {
    // The work of a hook does not count in the CPU time of a transaction. So the time on the clock is what ends it here
    useServer({ FERROBASE_SERVER_CODE_TRANSACTION_WALL_LIMIT_MS: '1000' })

    test('an event whose runs do not fit in 1 s has each run and each action one time', async () => {
        const member = await clients.signIn('member')
        // More than the 25 of the second attempt. Each action is a job, so more rules only take more time
        const texts = names(30)
        const ids = await addRules(member, texts)
        await member.connection.call('core.probeSlow', { isSlow: true })
        await addLabels(member, ['a label'])
        // Not `settleJobs`, which goes on to the next try
        await server.jobs.idle()
        // The server refused the transaction of the first attempt
        expect(await runsOf(member)).toEqual([])
        await member.connection.call('core.probeSlow', { isSlow: false })
        await settleJobs(server)

        const runs = await runsOf(member)
        expect(runs.map(({ rule }) => rule).sort()).toEqual(ids.toSorted())
        const done = {
            matched: true,
            error: null,
            results: [{ ref: 'gadgets:note', status: 'ok' }],
        }
        for (const run of runs) expect(run).toMatchObject(done)
        // The refused attempt with all the rules, then a part of 25, and at least one job for the rest
        const attempts = await member.connection.call('core.probeGet', {
            key: `attempts ${member.id}`,
        })
        expect(attempts).toBeGreaterThanOrEqual(3)
        // In the order of the rules, as with one transaction
        expect(await notesOf(member)).toEqual(texts)
    })
})

describe('with the limits of the product', () => {
    useServer()

    test('a run that the server can never write is in the history as an error', async () => {
        const member = await clients.signIn('member')
        await addRules(member, ['rule 000', 'stuck', 'rule 002'])
        await addLabels(member, ['a label'])
        await settleJobs(server, { expected: 'This run cannot be written.' })
        const runs = await runsOf(member)
        const rules = await rows(member, 'core/rules')
        const byName = (name: string) => rules.find(rule => rule.name === name)
        const runOf = (name: string) => runs.filter(({ rule }) => rule === byName(name)?.id)
        expect(runs).toHaveLength(3)
        expect(runOf('stuck')).toMatchObject([{ matched: false, error: TOO_SLOW, results: [] }])
        for (const name of ['rule 000', 'rule 002']) {
            expect(runOf(name)).toMatchObject([{ matched: true, error: null }])
        }
        // It was the write that failed, and not the evaluation of the rule
        for (const rule of rules) expect(rule).toMatchObject({ enabled: true, failed_runs: 0 })
        expect(await notesOf(member)).toEqual(['rule 000', 'rule 002'])
    })

    test('a package that ends each job takes no run from the next record, and no rule has the fault', async () => {
        const admin = await clients.signIn('admin')
        const ids = [
            ...(await addRules(admin, ['of the organization'], 'org')),
            ...(await addRules(admin, ['of the owner of the label'])),
        ]
        const [slow, good] = await addLabels(admin, ['no end', 'a label'])
        await settleJobs(server)
        const runs = await runsOf(admin)
        const error = 'The server could not find out if this event is for this rule.'
        expect(runs).toHaveLength(4)
        const rules = await rows(admin, 'core/rules')
        for (const id of ids) {
            const ofRule = runs.filter(({ rule }) => rule === id)
            expect(ofRule.find(run => run.record_id === slow)).toMatchObject({
                matched: false,
                error,
            })
            expect(ofRule.find(run => run.record_id === good)).toMatchObject({
                matched: true,
                error: null,
                results: [{ status: 'ok' }],
            })
            expect(rules.find(rule => rule.id === id)).toMatchObject({ failed_runs: 0 })
        }
        // With the name of the package and of the trigger, and no value of the record
        expect(await rows(admin, 'core/notifications')).toMatchObject([
            {
                type: 'automation_disabled',
                title: 'Some rules do not run',
                body: 'The app “gadgets” has a problem with the trigger “Added”. The rules with this trigger did not run for some events.',
            },
        ])
    })
})
