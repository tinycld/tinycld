// A run whose last attempt also failed: the log says it at once, and the history after a week.

import type { Db } from 'ferrobase:server'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { endLostRuns } from '@tinycld/core/server/internal/automation/lost-runs'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { startRequested } from '@tinycld/core/server/internal/automation/request-run'
import { runStep } from '@tinycld/core/server/internal/automation/run-step'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

const LOST = 'The server could not finish this run.'

describe('the job of each day', () => {
    // No client writes a run
    const PROBE = `
import { jobs, rpc } from 'ferrobase:server'

rpc.define('core.probeRuns', async ({ op, collection, records }, { admin }) => {
    if (op === 'job') return jobs.enqueue('automation-lost-runs', {})
    if (op === 'add') return admin.db.batch(records.map(record => ({ create: collection, record })))
    return admin.db.find(collection, { limit: 1000 })
})
`
    const DAY = 24 * 3_600_000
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

    const id = (kind: number, index: number) =>
        `0000000000${kind}${String(index).padStart(15, '0')}`

    test('ends each run that is open for more than a week, and no other one', async () => {
        const boss = await clients.signIn('owner')
        const probe = (args: Row) => boss.connection.call('core.probeRuns', args)
        // More than a page of rules
        const rules = Array.from({ length: 130 }, (_, index) => ({
            id: id(1, index),
            name: 'rule',
            scope: 'org',
            owner: boss.id,
            trigger_ref: 'core:manual',
            conditions: { match: 'all', groups: [] },
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }],
        }))
        await probe({ op: 'add', collection: 'core/rules', records: rules })
        const now = await server.clock.advance(0)
        const plan = { trigger: 'core:manual', actions: [] }
        const run = (index: number, rule: number, values: Row) => ({
            id: id(2, index),
            rule: id(1, rule),
            results: [],
            run_plan: plan,
            ...values,
        })
        const lost = Array.from({ length: 120 }, (_, index) =>
            run(index, index === 0 ? 129 : 5, { fired_at: now - 8 * DAY })
        )
        const others = [
            run(500, 5, { fired_at: now - 6 * DAY }),
            run(501, 5, { fired_at: now - 8 * DAY, finished_at: now - 8 * DAY, run_plan: null }),
        ]
        await probe({ op: 'add', collection: 'core/rule_runs', records: [...lost, ...others] })

        await probe({ op: 'job' })
        await server.jobs.idle()

        const runs = (await probe({ op: 'find', collection: 'core/rule_runs' })) as Row[]
        const ended = runs.filter(({ error }) => error === LOST)
        expect(ended.map(row => row.id).sort()).toEqual(lost.map(row => row.id))
        for (const row of ended) {
            expect(row).toMatchObject({ run_plan: null, finished_at: expect.any(Number) })
        }
        expect(runs.find(row => row.id === id(2, 500))).toMatchObject({
            finished_at: null,
            error: null,
            run_plan: plan,
        })
        // The stop of a server is no failure of the rule
        const stored = (await probe({ op: 'find', collection: 'core/rules' })) as Row[]
        expect(stored.filter(({ failed_runs }) => Number(failed_runs) > 0)).toEqual([])
    })
})

describe('the time of the job', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('a job with more to do goes on in a new one', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const pages: unknown[] = []
        const ruleOf = (index: number) => ({ id: `r${String(index).padStart(3, '0')}` })
        const db = {
            async find(_collection: string, query: object) {
                pages.push(query)
                return Array.from({ length: 100 }, (_, index) => ruleOf(index))
            },
            async transaction(work: (tx: object) => unknown, { key }: { key: string }) {
                // As the server, which refuses another key
                expect(key).toMatch(/^[\w-]{16,64}$/)
                now += 6_000
                return work({ find: async () => [], update: vi.fn() })
            },
        }
        const server = { jobs: { enqueue: vi.fn() }, log: { warn: vi.fn() } }
        await endLostRuns({ afterRule: 'q' }, ...([db, server] as unknown as [never, never]))
        expect(pages).toMatchObject([{ where: { id: { _gt: 'q' } } }])
        expect(server.jobs.enqueue).toHaveBeenCalledExactlyOnceWith('automation-lost-runs', {
            afterRule: 'r099',
        })
    })
})

describe('when the last attempt cannot write the end of a run', () => {
    const RUN = {
        id: 'run',
        rule: 'rule',
        results: [],
        finished_at: null,
        run_plan: null as object | null,
    }
    const RULE = { id: 'rule', name: 'A', scope: 'org', owner: 'ada', enabled: true }

    function broken(run: typeof RUN) {
        const get = async (collection: string, id: string) => {
            if (collection === 'users') return { id, role: 'admin' }
            return collection === 'core/rules' ? RULE : run
        }
        const transaction = () => Promise.reject(new Error('the disk is full'))
        const log = { warn: vi.fn(), error: vi.fn() }
        const db = { get, transaction } as unknown as Db
        const server = { log, checkOffRule: vi.fn() }
        return { db, log, server: server as unknown as EngineServer & typeof server }
    }

    test('the log has the ids of the run and of its action', async () => {
        const plan = {
            trigger: 'core:manual',
            owner: 'ada',
            depth: 0,
            evenIfOff: false,
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'a secret' } }],
            fields: null,
        }
        const { db, log, server } = broken({ ...RUN, run_plan: plan })
        const step = runStep({ runIds: ['run'], action: 0 }, 5, db, server)
        await expect(step).rejects.toThrow('the disk is full')
        expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.step', expect.any(String), {
            ruleId: 'rule',
            runId: 'run',
            action: 'core:notify',
        })
    })

    test('the log has the ids of a run that did not start', async () => {
        const { db, log, server } = broken(RUN)
        const start = startRequested({ runId: 'run', depth: 0, evenIfOff: false }, 5, db, server)
        await expect(start).rejects.toThrow('the disk is full')
        expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.start', expect.any(String), {
            ruleId: 'rule',
            runId: 'run',
        })
    })
})
