// How the dispatch of an event goes on when its transaction fails: with smaller parts, and at last with an error in the
// history. `slow-transaction.test.ts` has the same with a real server.

import type { Db } from 'ferrobase:server'
import type { TriggerParts } from '@tinycld/core/server/automation/registry'
import type {
    DispatchPayload,
    EngineServer,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { StepPayload } from '@tinycld/core/server/internal/automation/runs'
import { afterEach, expect, test, vi } from 'vitest'

const ATTEMPTS = 5
const NOT_FINISHED = 'The server could not finish this rule in time.'

const ruleOf = (id: string, values: object) => ({
    id,
    name: id,
    enabled: true,
    failed_runs: 0,
    position: 0,
    stop_processing: false,
    trigger_ref: 'stub:card-added',
    trigger_config: { form: id },
    conditions: { match: 'all', groups: [] } as object,
    actions: [{ uid: 'a', ref: 'stub:act', params: {} }],
    ...values,
})
const ofOrg = (id: string, values: object = {}) =>
    ruleOf(id, { scope: 'org', owner: 'boss', ...values })
const of = (owner: string, id: string, values: object = {}) =>
    ruleOf(id, { scope: 'personal', owner, ...values })
type TestRule = ReturnType<typeof ofOrg> & { owner: string }
const many = (count: number, make: (id: string, index: number) => object) =>
    Array.from({ length: count }, (_, index) =>
        make(String(index).padStart(3, '0'), index)
    ) as TestRule[]
const ofAda = (count: number, valuesOf: (index: number) => object = () => ({})) =>
    many(count, (id, index) => of('ada', `ada-${id}`, valuesOf(index)))
const idsOf = (rules: readonly { id: string }[]) => rules.map(({ id }) => id)

interface TestRun {
    id: string
    rule: string
    record_id: string
    error: string | null
    run_plan: object | null
}

/** A server that keeps what a transaction wrote only when it commits, and runs each job up to 5 times. */
async function start(given: readonly object[], parts: TriggerParts = {}, changes = ['c0']) {
    vi.resetModules()
    const registry = await import('@tinycld/core/server/automation/registry')
    const { dispatch } = await import('@tinycld/core/server/internal/automation/dispatch')
    const rules = [...given] as TestRule[]
    const world = {
        rules,
        /** The most runs that fit in one transaction. */
        fits: Number.POSITIVE_INFINITY,
        /** The rules whose run cannot be written, but its error can. */
        failing: new Set<string>(),
        /** No run can be written at all. */
        isFull: false,
        isReadable: true,
        card: { id: 'c', title: 'now' } as object | null,
        /** Called before each transaction. An error in it is a stop of the server. */
        beforeTransaction: (_key: string, _attempt: number) => {},
    }
    const card = async () => world.card
    registry.provideAutomation(
        'stub',
        {
            triggers: [
                {
                    id: 'card-added',
                    label: 'Added',
                    collection: 'stub/cards',
                    on: 'create',
                    fields: ['title'],
                },
            ],
        },
        {
            server: {
                hooks: { beforeCommit: vi.fn(), after: vi.fn() },
                db: {
                    get: card,
                    as: () => ({ get: async () => (world.isReadable ? world.card : null) }),
                },
                rpc: { define: vi.fn() },
            } as never,
            schema: { 'stub/cards': { fields: { title: { type: 'text' } } } },
            triggers: {
                'card-added': { owners: () => rules.map(({ owner }) => owner), ...parts },
            },
        }
    )

    const runs: TestRun[] = []
    const waiting: DispatchPayload[] = []
    const steps: string[][] = []
    const parted: number[] = []
    /** What the open transaction undoes when it fails. */
    let undo: (() => void)[] = []
    const add = <T>(list: T[], item: T) => {
        list.push(item)
        undo.push(() => void list.splice(list.indexOf(item), 1))
    }
    let made = 0
    let created = 0
    const tx = {
        async get(collection: string, id: string) {
            if (collection === 'users') return { id, role: 'admin' }
            return rules.find(rule => rule.id === id) ?? null
        },
        find: async () => rules.filter(({ enabled }) => enabled),
        async create(_collection: string, values: Omit<TestRun, 'id'>) {
            created += 1
            const isFailing = world.failing.has(values.rule) && values.run_plan !== null
            if (world.isFull || isFailing || created > world.fits) throw new Error('too slow')
            made += 1
            const run = { id: `run-${made}`, ...values }
            add(runs, run)
            return run
        },
        async update(_collection: string, id: string, set: object) {
            const rule = rules.find(rule => rule.id === id)
            if (rule === undefined) throw new Error('not found')
            const before = { ...rule }
            undo.push(() => void Object.assign(rule, before))
            return Object.assign(rule, set)
        },
    }
    const enqueue = async (name: string, payload: object) => {
        if (name === 'automation-step') add(steps, (payload as StepPayload).runIds)
        else add(waiting, payload as DispatchPayload)
        return 'a job'
    }
    const log = { warn: vi.fn(), error: vi.fn() }
    const notify = { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() }
    const server = { log, notify, jobs: { enqueue } } as unknown as EngineServer

    /** Runs the next job to its end, and gives the number of its attempts, or null when the last one failed. */
    async function runJob() {
        const payload = waiting.shift()
        if (payload === undefined) throw new Error('no job waits')
        const answers = new Map<string, unknown>()
        for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
            const transaction = async (
                body: (given: typeof tx) => unknown,
                { key }: { key: string }
            ) => {
                if (answers.has(key)) return answers.get(key)
                world.beforeTransaction(key, attempt)
                undo = []
                created = 0
                try {
                    const answer = await body(tx)
                    answers.set(key, answer)
                    if (key.startsWith('runs-of') && created > 0) parted.push(created)
                    return answer
                } catch (error) {
                    for (const step of undo.reverse()) step()
                    throw error
                }
            }
            try {
                await dispatch(payload, attempt, { ...tx, transaction } as unknown as Db, server)
                return attempt
            } catch {
                // The server runs the job again
            }
        }
        return null
    }
    async function runAll() {
        const attempts: (number | null)[] = []
        while (waiting.length > 0) attempts.push(await runJob())
        return attempts
    }
    waiting.push({
        triggerRef: 'stub:card-added',
        depth: 0,
        sourceRule: null,
        changes: JSON.stringify(
            changes.map(id => ({
                id,
                collection: 'stub/cards',
                operation: 'create',
                snapshot: { title: 'then' },
                changed: [],
            }))
        ),
    })
    const ruleOfRun = (id: string) => runs.find(run => run.id === id)?.rule
    return {
        world,
        runs,
        waiting,
        log,
        parted,
        runJob,
        runAll,
        /** The rules of each list of runs whose actions go one after the other. */
        started: () => steps.map(ids => ids.map(ruleOfRun)),
        ran: () => runs.map(({ rule }) => rule),
    }
}

afterEach(() => {
    vi.restoreAllMocks()
})

test.each([
    { fits: 25, size: 25 },
    { fits: 24, size: 6 },
    { fits: 1, size: 1 },
])('each rule has one run when $fits runs fit in a transaction', async ({ fits, size }) => {
    const [org, ada] = [many(4, id => ofOrg(id)), ofAda(100)]
    const others = [of('bob', 'bob-1'), of('bob', 'bob-2'), of('eve', 'eve-1')]
    const { world, runAll, ran, parted, started } = await start([...org, ...ada, ...others])
    world.fits = fits
    const attempts = await runAll()
    expect(ran()).toEqual(idsOf([...org, ...ada, ...others]))
    expect(Math.max(...parted)).toBe(size)
    // Only one job looks for the size. The next ones start with it
    expect(attempts.filter(count => count !== 1)).toHaveLength(1)
    // One list has all the actions of a person, in the order of the rules
    const lists = started()
    expect(lists.flat()).toEqual(ran())
    expect(lists.filter(ids => ids.some(id => id?.startsWith('ada-')))).toHaveLength(1)
})

test('a rule that stops the others of a person also stops those of the next jobs', async () => {
    const ada = ofAda(100, index => ({ position: index, stop_processing: index === 30 }))
    const { world, runAll, ran, started } = await start([...ada, of('eve', 'eve-1')])
    world.fits = 25
    await runAll()
    expect(ran()).toEqual([...idsOf(ada.slice(0, 31)), 'eve-1'])
    expect(started()).toEqual([ran()])
})

test('the rules of a person have one time for their conditions, also in many jobs', async () => {
    let now = 0
    // Each look at the clock takes some time, so the conditions of 25 rules take less than 1 s, and those of 100 more
    vi.spyOn(Date, 'now').mockImplementation(() => {
        now += 5
        return now
    })
    const conditions = {
        match: 'all',
        groups: [{ match: 'all', conditions: [{ field: 'title', op: 'contains', value: 'then' }] }],
    }
    const { world, runAll, runs } = await start(ofAda(100, () => ({ conditions })))
    world.fits = 25
    await runAll()
    const noTime = 'Your other rules used the time for this event.'
    const isLate = runs.map(({ error }) => error === noTime)
    expect(runs).toHaveLength(100)
    expect(isLate.slice(0, 26)).not.toContain(true)
    expect(isLate.at(-1)).toBe(true)
})

test.each([
    ['the rest of the rules is gone', 'ada'],
    ['each rule is gone', 'all'],
    ['the values of the event are gone', 'record'],
])('the runs that wait for the next job start when %s', async (_, gone) => {
    const { world, runJob, runAll, waiting, started, runs } = await start([
        ...ofAda(100),
        of('eve', 'eve-1'),
    ])
    world.fits = 25
    await runJob()
    expect(runs).toHaveLength(25)
    expect(started()).toEqual([])
    if (gone === 'record') {
        const [payload] = waiting
        const [change] = JSON.parse(payload?.changes ?? '')
        waiting[0] = { ...(payload as DispatchPayload), changes: '' }
        waiting[0].changes = JSON.stringify([{ ...change, snapshot: null }])
        world.card = null
    } else {
        const isGone = ({ id }: TestRule) => gone === 'all' || (id > 'ada-024' && id < 'ada-1')
        const left = world.rules.filter(rule => !isGone(rule))
        world.rules.splice(0, world.rules.length, ...left)
    }
    await runAll()
    const first = idsOf(ofAda(25))
    expect(started()).toEqual([gone === 'ada' ? [...first, 'eve-1'] : first])
})

test('a rule that fails for ever gets an error in its history, and the others run', async () => {
    const ada = ofAda(6)
    const org = [ofOrg('org-1'), ofOrg('org-2')]
    const { world, runAll, runs, started, log } = await start([...org, ...ada, of('eve', 'eve-1')])
    world.failing = new Set(['org-1', 'ada-003'])
    await runAll()
    const failed = runs.filter(({ error }) => error !== null)
    const error = { error: NOT_FINISHED, run_plan: null, record_id: 'c0', matched: false }
    expect(failed).toMatchObject([
        { ...error, rule: 'org-1', finished_at: expect.any(Number) },
        { ...error, rule: 'ada-003', finished_at: expect.any(Number) },
    ])
    expect(runs.map(({ rule }) => rule)).toEqual(idsOf(world.rules))
    // It is a failure of these rules only
    const counted = world.rules.filter(({ failed_runs }) => failed_runs > 0)
    expect(counted.map(({ id, failed_runs }) => [id, failed_runs])).toEqual([
        ['org-1', 1],
        ['ada-003', 1],
    ])
    const ofPerson = started().filter(ids => ids.some(id => id?.startsWith('ada-')))
    expect(ofPerson).toHaveLength(1)
    expect(ofPerson[0]?.filter(id => id?.startsWith('ada-'))).toEqual(
        idsOf(ada).filter(id => id !== 'ada-003')
    )
    expect(log.error.mock.calls.map(([, , extra]) => extra)).toMatchObject([
        { trigger: 'stub:card-added', record: 'c0', nextRule: 'org-1', waitingRules: 9 },
        { trigger: 'stub:card-added', record: 'c0', nextRule: 'ada-003', waitingRules: 4 },
    ])
})

test('a person who cannot read the record hears nothing of a failure', async () => {
    const { world, runAll, runs } = await start([of('ada', 'ada-1'), of('eve', 'eve-1')], {
        accepts: () => {
            throw new Error('broken')
        },
    })
    world.isReadable = false
    await runAll()
    expect(runs).toEqual([])
})

test('the last attempt does not ask for the owners before a rule of the organization', async () => {
    const owners = vi.fn(() => Promise.reject(new Error('a value of the record')))
    const rules = [ofOrg('org-1'), of('ada', 'ada-1')]
    const { runAll, runs, log } = await start(rules, { owners })
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-1', error: NOT_FINISHED }])
    // Nobody knows if the event is of ada, so only the log can say it, with no value
    expect(log.error).toHaveBeenLastCalledWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c0',
        error: 'Error',
    })
})

test('when not even the error can be written, the log has the ids', async () => {
    const { world, runAll, runs, log } = await start([ofOrg('org-1'), ofOrg('org-2')])
    world.isFull = true
    expect(await runAll()).toEqual([null])
    expect(runs).toEqual([])
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c0',
        nextRule: 'org-1',
        waitingRules: 2,
    })
})

test('a change that no attempt reached gets a new job, and no error', async () => {
    const { world, runAll, runs } = await start([ofOrg('org-1')], {}, ['c0', 'c1'])
    // The server stops after the first change in each attempt but the last one
    world.failing.add('org-1')
    world.beforeTransaction = (key, attempt) => {
        if (attempt < ATTEMPTS && key.startsWith('hand-over')) throw new Error('a stop')
        // The first change is over
        if (key === 'hand-over-before-1') world.failing.clear()
    }
    expect(await runAll()).toEqual([5, 1])
    expect(runs).toMatchObject([
        { record_id: 'c0', error: NOT_FINISHED },
        { record_id: 'c1', error: null },
    ])
})
