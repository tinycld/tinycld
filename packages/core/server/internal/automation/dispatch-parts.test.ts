// How the dispatch of an event goes on when its transaction fails: with smaller parts, and at last with an error in the
// history. `slow-transaction.test.ts` has the same with a real server.

import type { Db } from 'ferrobase:server'
import type { TriggerParts } from '@tinycld/core/server/automation/registry'
import type { BrokenTriggerPayload } from '@tinycld/core/server/internal/automation/broken-trigger'
import type { FailedEventPayload } from '@tinycld/core/server/internal/automation/failed-event'
import { fakeRuleReads } from '@tinycld/core/server/internal/automation/fake-rule-reads'
import {
    type DispatchPayload,
    type EngineServer,
    eventsOf,
    rowsText,
} from '@tinycld/core/server/internal/automation/on-changes'
import { type StepPayload, TOO_SLOW } from '@tinycld/core/server/internal/automation/runs'
import { LARGEST_SIZE } from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { afterEach, describe, expect, test, vi } from 'vitest'

const ATTEMPTS = 5
const NOT_FINISHED = 'The server could not finish this rule in time.'
const OF_RECORD =
    'The server could not run this rule for this item. The item can be too large. This does not count as a failure of the rule.'
const NOT_KNOWN = 'The server could not find out if this event is for this rule.'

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

let endAttempt = (_error: Error) => {}
const never = () => new Promise<never>(() => {})
/** Code that the server ends with its attempt, such as a loop with no wait. */
const hang = () => {
    endAttempt(new Error('the job took too long'))
    return never()
}

/** A server that keeps what a transaction wrote only when it commits, and runs each job up to 5 times. */
async function start(given: readonly object[], parts: TriggerParts = {}, changes = ['c0']) {
    vi.resetModules()
    const registry = await import('@tinycld/core/server/automation/registry')
    const { dispatch, DISPATCH_ATTEMPTS } = await import(
        '@tinycld/core/server/internal/automation/dispatch'
    )
    const { writeFailedEvent } = await import(
        '@tinycld/core/server/internal/automation/failed-event'
    )
    const { writeBrokenTrigger } = await import(
        '@tinycld/core/server/internal/automation/broken-trigger'
    )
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
        /** The server is too busy to read a user, which is a part of each evaluation. */
        isBusy: false,
        card: { id: 'c', title: 'now' } as object | null,
        beforeAttempt: () => {},
        /** Called before each transaction. An error in it is a stop of the server. */
        beforeTransaction: (_key: string, _attempt: number) => {},
        /** Called after each commit. An error in it is a stop of the server too. */
        afterTransaction: (_key: string, _attempt: number) => {},
        /** Called before each read of a full rule. */
        beforeRule: () => {},
        /** Called before each write in `kv`. */
        beforeNote: (_value: unknown): unknown => undefined,
        /** Called for each run that is written. */
        onCreate: () => {},
        /** The rules of which no run can be written, also not its error. */
        unwritable: new Set<string>(),
        /** How many times a user was read, which each check of the access of a rule does. */
        userReads: 0,
        /** The people who cannot read the record. */
        unreadable: new Set<string>(),
        /** Where the server ends the attempt: no code of the job runs after it, also no `catch`. */
        stops: (_key: string, _attempt: number): 'before' | 'after' | undefined => undefined,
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
                    as: ({ id }: { id: string }) => ({
                        get: async () =>
                            world.isReadable && !world.unreadable.has(id) ? world.card : null,
                    }),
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
    const failed: FailedEventPayload[] = []
    const broken: BrokenTriggerPayload[] = []
    /** How many jobs of a broken trigger wait after each other. */
    const brokenJobs: number[] = []
    /** As the answer of `attemptAll`, for each of these jobs. */
    const attemptsOfBroken: (number | null)[] = []
    const notes = new Map<string, { value: unknown; end: number }>()
    const steps: string[][] = []
    const parted: number[] = []
    /** The server has one writer: a transaction waits for the one before it. */
    let writer: Promise<unknown> = Promise.resolve()
    /** What the open transaction undoes when it fails. */
    let undo: (() => void)[] = []
    const add = <T>(list: T[], item: T) => {
        list.push(item)
        undo.push(() => void list.splice(list.indexOf(item), 1))
    }
    let made = 0
    let created = 0
    const tx = {
        ...fakeRuleReads(
            () => rules,
            () => {
                world.userReads += 1
                if (world.isBusy) throw Object.assign(new Error('busy'), { code: 'server_busy' })
                return rules.map(({ owner }) => ({ id: owner, role: 'admin' }))
            }
        ),
        async get(_collection: string, id: string) {
            world.beforeRule()
            return rules.find(rule => rule.id === id) ?? null
        },
        async create(_collection: string, values: Omit<TestRun, 'id'>) {
            created += 1
            world.onCreate()
            const isFailing = world.failing.has(values.rule) && values.run_plan !== null
            if (world.isFull || isFailing || created > world.fits) throw new Error('too slow')
            if (world.unwritable.has(values.rule)) throw new Error('too slow')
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
        if (name === 'automation-step') {
            const { runIds } = payload as StepPayload
            add(steps, runIds)
            // Here each chain ends at once, so the chain of a next part does not wait
            await kv.delete(`open-chain:${runIds.at(-1)}`)
        } else if (name === 'automation-failed-event') add(failed, payload as FailedEventPayload)
        else if (name === 'automation-broken-trigger') add(broken, payload as BrokenTriggerPayload)
        else add(waiting, payload as DispatchPayload)
        return 'a job'
    }
    const kv = {
        async delete(key: string) {
            const before = notes.get(key)
            notes.delete(key)
            if (before) undo.push(() => notes.set(key, before))
        },
        async get(key: string) {
            const note = notes.get(key)
            return note !== undefined && note.end > Date.now() ? note.value : null
        },
        async set(key: string, value: unknown, given: { ifAbsent?: boolean; ttl?: number } = {}) {
            await world.beforeNote(value)
            if (given.ifAbsent && (await kv.get(key)) !== null) return false
            const before = notes.get(key)
            notes.set(key, { value, end: Date.now() + (given.ttl ?? Number.POSITIVE_INFINITY) })
            undo.push(() => (before ? notes.set(key, before) : notes.delete(key)))
            return true
        },
    }
    const log = { warn: vi.fn(), error: vi.fn() }
    const notify = { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() }
    const server = { log, notify, kv, jobs: { enqueue } } as unknown as EngineServer

    /** Runs the job to its end, and gives the number of its attempts, or null when the last one failed. */
    async function attemptAll(work: (attempt: number, db: Db) => Promise<void>, most = ATTEMPTS) {
        const answers = new Map<string, unknown>()
        const refusals = new Map<string, unknown>()
        for (let attempt = 1; attempt <= most; attempt++) {
            world.beforeAttempt()
            const commit = async (
                body: (given: typeof tx) => unknown,
                { key }: { key: string }
            ) => {
                // The same check as the server. The pattern of `\w` is A-Z, a-z, 0-9 and "_"
                if (!/^[\w-]{16,64}$/.test(key))
                    throw new TypeError(`db.transaction: ${key} is no key`)
                if (refusals.has(key)) throw refusals.get(key)
                if (answers.has(key)) return answers.get(key)
                world.beforeTransaction(key, attempt)
                undo = []
                created = 0
                let answer: unknown
                try {
                    answer = await body(tx)
                } catch (error) {
                    for (const step of undo.reverse()) step()
                    // The server also keeps the refusal of a hook
                    if (error instanceof Error && 'code' in error) refusals.set(key, error)
                    throw error
                }
                answers.set(key, answer)
                if (key.startsWith('runs-of') && created > 0) parted.push(created)
                world.afterTransaction(key, attempt)
                return answer
            }
            const transaction = (...given: Parameters<typeof commit>) => {
                const stop = world.stops(given[1].key, attempt)
                if (stop === 'before') return hang()
                const turn = writer.then(() => commit(...given))
                writer = turn.catch(() => {})
                return stop === 'after' ? turn.then(hang) : turn
            }
            const ended = new Promise<never>((_, reject) => {
                endAttempt = reject
            })
            try {
                await Promise.race([work(attempt, { ...tx, transaction } as unknown as Db), ended])
                return attempt
            } catch {
                // The server runs the job again
            }
        }
        return null
    }
    async function runJob() {
        const payload = waiting.shift()
        if (payload === undefined) throw new Error('no job waits')
        return attemptAll(
            (attempt, db) => dispatch(payload, attempt, db, server),
            DISPATCH_ATTEMPTS
        )
    }
    /** Gives the attempts of each job of the rules. */
    async function runAll() {
        const attempts: (number | null)[] = []
        while (waiting.length > 0) attempts.push(await runJob())
        for (const payload of failed.splice(0)) {
            await attemptAll((attempt, db) => writeFailedEvent(payload, attempt, db, server))
        }
        brokenJobs.push(broken.length)
        while (broken.length > 0) {
            // At one time, as on a server with more than one place for jobs
            const counts = await Promise.all(
                broken
                    .splice(0)
                    .map(payload =>
                        attemptAll((attempt, db) =>
                            writeBrokenTrigger(payload, attempt, db, server)
                        )
                    )
            )
            attemptsOfBroken.push(...counts)
            brokenJobs.push(broken.length)
        }
        return attempts
    }
    const addEvents = (records: readonly string[]) => {
        const event = { collection: 'stub/cards', operation: 'create' as const }
        const facts = { ...event, keys: ['title'] }
        const events = records.map(id => ({
            id,
            ...event,
            snapshot: { title: 'then' },
            changed: [],
        }))
        const base = { triggerRef: 'stub:card-added', depth: 0, sourceRule: null }
        waiting.push({ ...base, facts, changes: rowsText(events, facts) })
    }
    addEvents(changes)
    const ruleOfRun = (id: string) => runs.find(run => run.id === id)?.rule
    return {
        world,
        runs,
        waiting,
        addEvents,
        log,
        notify,
        parted,
        brokenJobs,
        attemptsOfBroken,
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
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    // So many runs take the 1 s of a transaction
    world.onCreate = () => {
        now += 1_000 / fits
    }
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
    const noTime =
        'Your other rules used the time for this event. Turn on fewer rules that search in long texts.'
    const isLate = runs.map(({ error }) => error === noTime)
    expect(runs).toHaveLength(100)
    expect(isLate.slice(0, 26)).not.toContain(true)
    expect(isLate.at(-1)).toBe(true)
})

test.each([
    ['the rest of the rules is gone', 'ada'],
    ['each rule is gone', 'all'],
    ['the values of the event are gone', 'record'],
    ['the trigger is gone', 'trigger'],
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
        const payload = waiting[0] as DispatchPayload
        const events = eventsOf(payload).map(event => ({ ...event, snapshot: null }))
        waiting[0] = { ...payload, changes: rowsText(events, payload.facts) }
        world.card = null
    } else if (gone === 'trigger') {
        waiting[0] = { ...(waiting[0] as DispatchPayload), triggerRef: 'stub:no-trigger' }
    } else {
        const isGone = ({ id }: TestRule) => gone === 'all' || (id > 'ada-024' && id < 'ada-1')
        const left = world.rules.filter(rule => !isGone(rule))
        world.rules.splice(0, world.rules.length, ...left)
    }
    await runAll()
    const first = idsOf(ofAda(25))
    expect(started()).toEqual([gone === 'ada' ? [...first, 'eve-1'] : first])
})

test('a rule whose run cannot be written has it in the history, and the others run', async () => {
    const ada = ofAda(6)
    const org = [ofOrg('org-1'), ofOrg('org-2')]
    const { world, runAll, runs, started, log } = await start([...org, ...ada, of('eve', 'eve-1')])
    world.failing = new Set(['org-1', 'ada-003'])
    await runAll()
    const failed = runs.filter(({ error }) => error !== null)
    const error = { error: TOO_SLOW, run_plan: null, record_id: 'c0', matched: false }
    expect(failed).toMatchObject([
        { ...error, rule: 'org-1', finished_at: expect.any(Number) },
        { ...error, rule: 'ada-003', finished_at: expect.any(Number) },
    ])
    expect(runs.map(({ rule }) => rule).sort()).toEqual(idsOf(world.rules).sort())
    // A slow server turns no rule off
    expect(world.rules.filter(({ failed_runs }) => failed_runs > 0)).toEqual([])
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
    const { world, runAll, runs, log } = await start([of('ada', 'ada-1')])
    world.failing.add('ada-1')
    world.beforeTransaction = (_key, attempt) => {
        // The person loses the access after the last try
        if (attempt === ATTEMPTS) world.isReadable = false
    }
    await runAll()
    expect(log.error).toHaveBeenCalled()
    expect(runs).toEqual([])
    expect(world.rules).toMatchObject([{ failed_runs: 0 }])
})

test('only the rule at which the tries end gets the error', async () => {
    const rules = [ofOrg('org-1'), ofOrg('org-2'), ofOrg('org-3'), of('ada', 'ada-1')]
    const { world, runAll, runs } = await start(rules, {
        wantsRule: ({ form }) => form !== 'org-1',
        fields: ({ config: { form } }) => (form === 'org-2' ? hang() : []),
    })
    await runAll()
    expect(runs.filter(({ error }) => error !== null)).toMatchObject([
        { rule: 'org-2', error: NOT_FINISHED },
    ])
    expect(runs.map(({ rule }) => rule).sort()).toEqual(['ada-1', 'org-2', 'org-3'])
    expect(world.rules.map(({ failed_runs }) => failed_runs)).toEqual([0, 1, 0, 0])
})

const LARGE_TEXT = 'x'.repeat(250_000)

test.each([
    { what: 'a long text', size: LARGEST_SIZE, body: LARGE_TEXT, error: OF_RECORD, count: 0 },
    // Few characters, but each value takes memory
    {
        what: 'many numbers',
        size: LARGEST_SIZE,
        body: Array.from({ length: 5_000 }, () => 0),
        error: OF_RECORD,
        count: 0,
    },
    {
        what: 'a shorter text',
        size: LARGEST_SIZE,
        body: 'x'.repeat(200_000),
        error: NOT_FINISHED,
        count: 1,
    },
    {
        what: 'a long text',
        size: LARGEST_SIZE + 1,
        body: LARGE_TEXT,
        error: NOT_FINISHED,
        count: 1,
    },
])('a rule of size $size that ends the tries for a record with $what has $count failures', async ({
    size,
    body,
    error,
    count,
}) => {
    const { runAll, runs, world } = await start([ofOrg('org-1', { size })], { fields: hang })
    world.card = { id: 'c', title: 'now', body }
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-1', error }])
    expect(world.rules).toMatchObject([{ failed_runs: count }])
})

// The engine evaluates no rule with an unknown size, but the rule can change between two attempts
test('a rule whose size is unknown at the end of the tries has a failure', async () => {
    const { runAll, runs, world } = await start([ofOrg('org-1', { size: 1 })], { fields: hang })
    world.card = { id: 'c', title: 'now', body: LARGE_TEXT }
    world.beforeTransaction = (_key, attempt) => {
        if (attempt === ATTEMPTS) Object.assign(world.rules[0] ?? {}, { size: null })
    }
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-1', error: NOT_FINISHED }])
    expect(world.rules).toMatchObject([{ failed_runs: 1 }])
})

test('no job goes back to a number of rules with which the server ended an earlier one', async () => {
    let inAttempt = 0
    const { world, runAll, parted, ran } = await start(ofAda(100), {
        // More than 30 rules in one attempt fill the memory of the server
        fields: () => {
            inAttempt += 1
            return inAttempt > 30 ? hang() : []
        },
    })
    vi.spyOn(Date, 'now').mockImplementation(() => 0)
    world.beforeAttempt = () => {
        inAttempt = 0
    }
    expect(await runAll()).toEqual([2, 1, 1, 1])
    expect(parted).toEqual([25, 25, 25, 25])
    expect(ran()).toEqual(idsOf(ofAda(100)))
})

/** The server stops at this rule in the last try, before the evaluation. */
const stopsAt = (ruleId: string) => (value: unknown) => {
    const { ruleId: at, step } = value as { ruleId?: string; step?: string }
    const isHere = at === ruleId && step === 'evaluates'
    return isHere ? hang() : undefined
}

test('a rule without a part in the event has no fault when the server stops after it', async () => {
    const { world, runAll, runs } = await start([ofOrg('org-1'), ofOrg('org-2')], {
        wantsRule: ({ form }) => form !== 'org-1',
    })
    world.failing.add('org-2')
    world.beforeNote = stopsAt('org-2')
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-2', error: TOO_SLOW }])
    expect(world.rules).toMatchObject([{ failed_runs: 0 }, { failed_runs: 0 }])
})

test('a read that a busy server ends is no fault of the rule', async () => {
    const { world, runAll, runs } = await start([ofOrg('org-1')])
    world.isBusy = true
    world.beforeTransaction = key => {
        if (key === 'give-up-the-event') world.isBusy = false
    }
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-1', error: TOO_SLOW }])
    expect(world.rules).toMatchObject([{ failed_runs: 0 }])
})

test('a write of the last try that fails one time gives no rule the fault', async () => {
    const { world, runAll, runs } = await start([ofOrg('org-1'), ofOrg('org-2')])
    world.isFull = true
    let isSlow = true
    world.beforeNote = value => {
        if (!isSlow || !JSON.stringify(value).includes('writes')) return
        isSlow = false
        throw new Error('too slow')
    }
    world.beforeTransaction = (_key, attempt) => {
        world.isFull = attempt < ATTEMPTS
    }
    await runAll()
    expect(isSlow).toBe(false)
    expect(runs[0]).toMatchObject({ rule: 'org-1', error: TOO_SLOW })
    expect(world.rules).toMatchObject([{ failed_runs: 0 }, { failed_runs: 0 }])
})

test('only an owner of the event hears of it when no try came to a rule', async () => {
    const rules = [of('abe', 'abe-1'), of('ada', 'ada-1')]
    const { world, runAll, runs } = await start(rules, { owners: () => ['ada'] })
    world.isFull = true
    world.beforeTransaction = (key, attempt) => {
        if (attempt === ATTEMPTS) world.isFull = false
        else if (key === 'rule-of-last-try') throw new Error('a stop')
    }
    await runAll()
    expect(runs).toMatchObject([{ rule: 'ada-1', error: TOO_SLOW }])
    expect(world.rules).toMatchObject([{ failed_runs: 0 }, { failed_runs: 0 }])
})

test('a rule that went off after the last try takes the event from no other rule', async () => {
    const rules = [ofOrg('org-1'), ofOrg('org-2'), of('ada', 'ada-1')]
    const { world, runAll, runs } = await start(rules)
    world.failing.add('org-1')
    world.afterTransaction = key => {
        // The last try has its rules now, and the last attempt reads them again
        const [first] = world.rules
        if (first && key === 'rule-of-last-try') first.enabled = false
    }
    await runAll()
    expect(runs.map(({ rule, error }) => [rule, error])).toEqual([
        ['org-2', null],
        ['ada-1', null],
    ])
})

test('the runs that the last try wrote do not come two times', async () => {
    const { world, runAll, runs, started } = await start([ofOrg('org-1')])
    world.beforeTransaction = (key, attempt) => {
        if (key.startsWith('runs-of') && attempt < ATTEMPTS - 1) throw new Error('too slow')
    }
    world.afterTransaction = (key, attempt) => {
        if (key.startsWith('runs-of') && attempt === ATTEMPTS - 1) throw new Error('a stop')
    }
    await runAll()
    expect(runs).toMatchObject([{ rule: 'org-1', error: null }])
    expect(started()).toEqual([['org-1']])
})

test('the time that the conditions of a person used stays after a rule that fails', async () => {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => {
        now += 5
        return now
    })
    const { world, runJob, waiting } = await start(ofAda(100))
    world.fits = 25
    await runJob()
    const cutOfNext = () => eventsOf(waiting[0] as DispatchPayload)[0]?.cut
    const before = cutOfNext()
    expect(before?.usedTime).toBeGreaterThan(0)
    world.failing.add('ada-025')
    expect(await runJob()).toBe(ATTEMPTS)
    expect(cutOfNext()).toEqual(before)
})

test('the refusal of a hook that the server keeps does not hold back the next rule', async () => {
    const { world, runAll, runs } = await start([ofOrg('org-1'), ofOrg('org-2')])
    let refusals = 0
    world.onCreate = () => {
        refusals += 1
        if (refusals > 1) return
        throw Object.assign(new Error('refused'), { code: 'rejected' })
    }
    await runAll()
    expect(runs.map(({ rule, error }) => [rule, error]).sort()).toEqual([
        ['org-1', TOO_SLOW],
        ['org-2', null],
    ])
})

test('the jobs take larger parts again when the runs are fast', async () => {
    const { world, runAll, parted, ran } = await start(ofAda(100))
    vi.spyOn(Date, 'now').mockImplementation(() => 0)
    world.beforeTransaction = (key, attempt) => {
        if (key.startsWith('runs-of') && attempt === 1 && parted.length === 0) {
            throw new Error('a stop')
        }
    }
    expect(await runAll()).toEqual([2, 1])
    expect(parted).toEqual([25, 75])
    expect(ran()).toEqual(idsOf(ofAda(100)))
})

describe('when a function of the package fails', () => {
    const rules = [ofOrg('org-1'), ofOrg('org-2'), ofOrg('org-3'), of('ada', 'ada-1')]
    const broken = () => Promise.reject(new Error('a value of the record'))
    const namesOf = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`)
    const HOUR = 60 * 60 * 1000

    /** Each wait ends at once, and the clock has its time. */
    function skipWaits() {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        vi.setTimerTickMode('nextTimerAsync')
    }
    afterEach(() => {
        vi.useRealTimers()
    })

    test.each([
        ['accepts', { accepts: broken }, ['ada-1']],
        ['accepts, that ends the attempt', { accepts: hang }, ['ada-1']],
        ['accepts, that waits for ever', { accepts: never }, ['ada-1']],
        // Nobody knows if the event is of ada
        ['owners', { owners: broken }, []],
        ['owners, that ends the attempt', { owners: hang }, []],
        ['owners, that waits for ever', { owners: never }, []],
    ])('the event ends and no rule has the fault: %s', async (_, parts, personal) => {
        skipWaits()
        const { world, runAll, runs, log, notify } = await start(rules, parts)
        // Not one job with all its attempts for each rule
        expect(await runAll()).toEqual([5])
        const error = { error: NOT_KNOWN, matched: false, record_id: 'c0' }
        const org = ['org-1', 'org-2', 'org-3']
        expect(runs).toMatchObject([...org, ...personal].map(rule => ({ ...error, rule })))
        expect(world.rules.map(({ failed_runs }) => failed_runs)).toEqual([0, 0, 0, 0])
        const ids = { trigger: 'stub:card-added', records: ['c0'] }
        const lines = log.error.mock.calls.map(([, , extra]) => extra)
        expect(lines).toContainEqual({ ...ids, organizationRules: 3, personalRules: 1 })
        const unknown = lines.filter(line => 'personalRules' in line && 'error' in line)
        expect(unknown).toMatchObject(personal.length > 0 ? [] : [{ ...ids, personalRules: 1 }])
        expect(notify.notifyAdministrators).toHaveBeenCalledTimes(1)
        const told = JSON.stringify([log.error.mock.calls, notify.notifyAdministrators.mock.calls])
        expect(told).not.toContain('a value')
    })

    test('a rule that is younger than the event has no error of it', async () => {
        skipWaits()
        const young = { enabled_at: 2_000 }
        const given = [ofOrg('org-1'), ofOrg('org-2', young), of('ada', 'ada-1', young)]
        const { runAll, runs, waiting } = await start(given, { accepts: broken })
        const [job] = waiting
        if (job !== undefined) job.at = 1_000
        await runAll()
        expect(runs).toMatchObject([{ rule: 'org-1', error: NOT_KNOWN }])
    })

    test('a rule that was turned on after the job read the list does not run', async () => {
        const rule = { ...ofOrg('org-1'), enabled_at: 500 }
        const { world, runAll, runs, waiting } = await start([rule])
        // A person turns the rule off and on between the two reads of it
        world.beforeRule = () => {
            rule.enabled_at = 2_000
        }
        const [job] = waiting
        if (job !== undefined) job.at = 1_000
        await runAll()
        expect(runs).toEqual([])
    })

    test('of `accepts`, only an owner who can read the record hears of it', async () => {
        const persons = [of('ada', 'ada-1'), of('bob', 'bob-1')]
        const parts = { accepts: broken, owners: () => ['ada'] }
        const { world, runAll, runs, addEvents } = await start(persons, parts)
        world.isReadable = false
        await runAll()
        expect(runs).toEqual([])
        world.isReadable = true
        addEvents(['c1'])
        await runAll()
        expect(runs).toMatchObject([{ rule: 'ada-1', error: NOT_KNOWN, record_id: 'c1' }])
    })

    test.each([
        // The first attempt asks for each record, and each later one for one record
        { how: 'an error', accepts: broken, jobs: 20, calls: 20 * (50 + 3) },
        // The first attempt has time for 3 records
        // A second job has the records that the first one did not ask for
        { how: 'a wait with no end', accepts: never, jobs: 40, calls: 40 * (3 + 3) },
        { how: 'an end of the attempt', accepts: hang, jobs: 40, calls: 40 * 4 },
    ])('for 1,000 records with $how, there are few jobs, calls and errors', async given => {
        skipWaits()
        const accepts = vi.fn(given.accepts)
        const org = [ofOrg('org-1'), ofOrg('org-2')]
        const parts = { accepts, owners: () => [] }
        const { runAll, runs, notify, addEvents } = await start(org, parts, namesOf(1_000))
        // The first one is the job of the write, which makes one for 50 records
        expect(await runAll()).toEqual([1, ...Array(given.jobs).fill(5)])
        expect(accepts).toHaveBeenCalledTimes(given.calls)
        expect(runs.map(({ rule }) => rule)).toEqual(['org-1', 'org-2'])
        expect(notify.notifyAdministrators).toHaveBeenCalledTimes(1)

        vi.setSystemTime(Date.now() + HOUR)
        addEvents(['later'])
        await runAll()
        expect(runs.slice(2)).toMatchObject([{ record_id: 'later' }, { record_id: 'later' }])
        expect(notify.notifyAdministrators).toHaveBeenCalledTimes(1)
        vi.setSystemTime(Date.now() + 24 * HOUR)
        addEvents(['a day later'])
        await runAll()
        expect(notify.notifyAdministrators).toHaveBeenCalledTimes(2)
    })

    test.each([
        ['fail', broken],
        ['wait for ever', never],
        ['end the attempt', hang],
    ])('the first 10 records that %s do not hold back the good ones', async (_, fail) => {
        skipWaits()
        const bad = new Set(namesOf(10))
        const accepts = ({ id }: { id: string }) => (bad.has(id) ? fail() : true)
        const { runAll, runs } = await start([ofOrg('org-1')], { accepts }, namesOf(50))
        await runAll()
        const good = runs.filter(({ error }) => error === null)
        expect(good.map(({ record_id }) => record_id).sort()).toEqual(namesOf(50).slice(10).sort())
        expect(runs).toHaveLength(41)
    })

    test.each([
        ['wait for ever', never, [0, 1, 2, 12, 25, 37]],
        ['end the attempt', hang, [0, 12, 25, 37]],
    ])('the good records run when all that the job asked for %s', async (_, fail, asked) => {
        skipWaits()
        const bad = new Set(asked.map(index => `c${index}`))
        const accepts = ({ id }: { id: string }) => (bad.has(id) ? fail() : true)
        const { runAll, runs } = await start([ofOrg('org-1')], { accepts }, namesOf(50))
        await runAll()
        const good = runs.filter(({ error }) => error === null)
        const expected = namesOf(50).filter(id => !bad.has(id))
        expect(good.map(({ record_id }) => record_id).sort()).toEqual(expected.sort())
    })

    test('a server that ends the first attempt early gives each record one run', async () => {
        skipWaits()
        const accepts = () => {
            vi.setSystemTime(Date.now() + 3_000)
            return true
        }
        const { world, runAll, runs } = await start([ofOrg('org-1')], { accepts }, namesOf(6))
        world.afterTransaction = key => {
            if (key === 'changes-of-next-job') throw new Error('a stop')
        }
        await runAll()
        expect(runs.map(({ record_id }) => record_id).sort()).toEqual(namesOf(6))
    })

    test('each rule has its error, also when one attempt has no time for all', async () => {
        const org = many(120, id => ofOrg(id))
        const { world, runAll, runs, log } = await start(org, { accepts: broken })
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        world.onCreate = () => {
            now += 100
        }
        await runAll()
        expect(runs.map(({ rule }) => rule)).toEqual(idsOf(org))
        const lines = log.error.mock.calls.map(([, , extra]) => extra)
        expect(lines.filter(line => 'ruleIds' in line)).toEqual([])
    })

    describe('the errors of the rules of a person', () => {
        const people = ['ada', 'bob', 'cleo']
        const rulesEach = (count: number) =>
            people.flatMap(owner =>
                Array.from({ length: count }, (_, index) => of(owner, `${owner}-${index}`))
            ) as TestRule[]
        const ofPeople = { accepts: broken, owners: () => people }

        /** `writes` has the number of rows of each write that was tried, which its key says. */
        async function startCounting(rules: readonly TestRule[]) {
            const started = await start(rules, ofPeople)
            const writes: number[] = []
            started.world.beforeTransaction = key => {
                if (!key.startsWith('broken-trigger-of-')) return
                writes.push(Number(/^broken-trigger-of-(\d+)-/.exec(key)?.[1] ?? 1))
            }
            return { ...started, writes }
        }

        /** Rules of one person with ids as long as those that the server makes. */
        const longOfAda = (count: number) =>
            many(count, id => of('ada', `ada-rule-of-ten-digits-${id}`))

        /** Each row takes 100 ms, and a job has 5 s. */
        function slowDown(world: { onCreate: () => void }) {
            let now = 0
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            world.onCreate = () => {
                now += 100
            }
        }

        test('are one write for each person, with one read of their access', async () => {
            const one = await startCounting(rulesEach(1))
            await one.runAll()
            const many = await startCounting(rulesEach(4))
            await many.runAll()

            expect(many.runs).toHaveLength(12)
            expect(many.writes).toEqual([4, 4, 4])
            expect(many.world.userReads).toBe(one.world.userReads)
        })

        test('are in parts of 100 for a person with more rules', async () => {
            const rules = longOfAda(250)
            const { runAll, runs, writes, log } = await startCounting(rules)
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(idsOf(rules))
            expect(writes).toEqual([100, 100, 50])
            expect(log.warn).not.toHaveBeenCalled()
        })

        test('keep the smaller size after a part that fails, also in the next jobs', async () => {
            const rules = longOfAda(250)
            const { world, runAll, runs, writes, brokenJobs } = await startCounting(rules)
            slowDown(world)
            world.fits = 30
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(idsOf(rules))
            expect(writes).toEqual([100, 50, ...Array(10).fill(25)])
            expect(brokenJobs.length).toBeGreaterThan(2)
        })

        test('are in parts of 100 again after the one rule that cannot be written', async () => {
            const rules = longOfAda(250)
            const { world, runAll, runs, writes } = await startCounting(rules)
            const bad = 'ada-rule-of-ten-digits-005'
            world.unwritable.add(bad)
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(idsOf(rules).filter(id => id !== bad))
            // The attempts of the job try the rule again, and the last one goes to the end
            expect(writes.slice(0, 11)).toEqual([100, 50, 25, 12, 6, 3, 3, 1, 1, 1, 100])
        })

        test('stop when the time ends and each write fails, and the log says it', async () => {
            const { world, runAll, runs, log, brokenJobs } = await startCounting(longOfAda(300))
            let now = 0
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            world.beforeTransaction = key => {
                if (!key.startsWith('broken-trigger-of-')) return
                now += 10
                throw new Error('the disk is full')
            }
            await runAll()

            expect(runs).toEqual([])
            expect(brokenJobs).toEqual([1, 0])
            const lines = log.error.mock.calls.map(([, , extra]) => extra)
            expect(lines.filter(line => 'ruleIds' in line)).toMatchObject([{ isStopped: true }])
        })

        test('go on at the right rule in a next job, inside the rules of a person', async () => {
            const rules = longOfAda(250)
            const { world, runAll, runs, writes, brokenJobs } = await startCounting(rules)
            slowDown(world)
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(idsOf(rules))
            expect(writes).toEqual([100, 100, 50])
            expect(brokenJobs.length).toBeGreaterThan(2)
        })

        test('are written one by one, and the log says it, when a part fails', async () => {
            const { world, runAll, runs, log } = await start(rulesEach(2), ofPeople)
            world.fits = 1
            await runAll()

            expect(runs).toHaveLength(6)
            expect(log.warn).toHaveBeenCalledWith('automation.dispatch', expect.any(String), {
                trigger: 'stub:card-added',
                rules: 2,
                error: 'Error',
            })
        })

        test.each([
            'before',
            'after',
        ] as const)('are there one time when the job ends %s the write of the second person', async at => {
            const rules = rulesEach(4)
            const { world, runAll, runs, attemptsOfBroken } = await start(rules, ofPeople)
            world.stops = (key, attempt) =>
                attempt === 1 && key === 'broken-trigger-of-4-bob-0' ? at : undefined
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(idsOf(rules))
            expect(attemptsOfBroken).toEqual([2])
        })

        test('are not there for a person without access, and the others have theirs', async () => {
            const { world, runAll, runs } = await start(rulesEach(2), ofPeople)
            world.unreadable.add('bob')
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(['ada-0', 'ada-1', 'cleo-0', 'cleo-1'])
        })

        test('are not there for a person who loses the access during the job', async () => {
            const { world, runAll, runs } = await start(rulesEach(2), ofPeople)
            world.afterTransaction = key => {
                if (key === 'broken-trigger-of-2-ada-0') world.unreadable.add('bob')
            }
            await runAll()

            expect(runs.map(({ rule }) => rule)).toEqual(['ada-0', 'ada-1', 'cleo-0', 'cleo-1'])
        })
    })

    describe('and one job has no time for all the errors', () => {
        const people = Array.from({ length: 30 }, (_, index) => `person-${index}`)
        const personal = people.flatMap(owner =>
            [0, 1, 2].map(index => of(owner, `${owner}-rule-${index}`))
        )
        const all = [...many(6, id => ofOrg(id)), ...personal]
        const rulesOf = (lines: readonly { rule: string }[]) => lines.map(({ rule }) => rule).sort()

        /** Each row takes 1 s, and a job has 5 s. */
        async function startSlow(parts: TriggerParts, changes?: string[]) {
            const started = await start(all, { accepts: broken, ...parts }, changes)
            const clock = { now: 0 }
            vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
            started.world.onCreate = () => {
                clock.now += 1_000
            }
            const lost = () =>
                started.log.error.mock.calls
                    .map(([, , extra]) => extra)
                    .filter(line => 'ruleIds' in line)
            return { ...started, clock, lost }
        }

        test('the next jobs go on, and ask the package one time', async () => {
            const owners = vi.fn(() => people)
            const { runAll, runs, lost, brokenJobs } = await startSlow({ owners })
            await runAll()
            expect(rulesOf(runs)).toEqual(idsOf(all).sort())
            expect(owners).toHaveBeenCalledTimes(1)
            // One job at a time, so the jobs of other triggers have a place
            expect(Math.max(...brokenJobs)).toBe(1)
            expect(brokenJobs.length).toBeGreaterThan(10)
            expect(lost()).toEqual([])
        })

        test('a person whose event is a later one has the error of that event', async () => {
            const owners = ({ id }: { id: string }) =>
                id === 'c0' ? people.slice(0, 10) : people.slice(5)
            const { runAll, runs } = await startSlow({ owners }, ['c0', 'c1'])
            await runAll()
            expect(rulesOf(runs)).toEqual(idsOf(all).sort())
            const first = runs.filter(({ record_id }) => record_id === 'c0')
            expect(first).toHaveLength(6 + 10 * 3)
        })

        test.each(['before', 'after'])('a stop %s a write gives one line', async at => {
            const { world, runAll, runs } = await startSlow({ owners: () => people })
            let writes = 0
            let isDown = false
            // The first attempt of each job writes nothing after its third row
            const stop = (key: string, attempt: number) => {
                if (attempt > 1) isDown = false
                else if (key.startsWith('broken-trigger-of-')) writes += 1
                if (attempt > 1 || writes === 0) return
                isDown ||= writes % 3 === 0
                if (isDown) throw new Error('a stop')
            }
            if (at === 'before') world.beforeTransaction = stop
            else world.afterTransaction = stop
            await runAll()
            expect(rulesOf(runs)).toEqual(idsOf(all).sort())
        })

        test('a stop after the start of the next job gives one next job', async () => {
            const { world, runAll, runs, brokenJobs } = await startSlow({ owners: () => people })
            let stops = 0
            world.afterTransaction = (key, attempt) => {
                if (key !== 'broken-trigger-next' || attempt > 1) return
                stops += 1
                throw new Error('a stop')
            }
            await runAll()
            expect(rulesOf(runs)).toEqual(idsOf(all).sort())
            expect(stops).toBeGreaterThan(10)
            expect(Math.max(...brokenJobs)).toBe(1)
        })

        test('a rule whose error cannot be written holds back no other one', async () => {
            const { world, runAll, runs, lost } = await startSlow({ owners: () => people })
            world.unwritable.add('person-3-rule-1')
            await runAll()
            const others = idsOf(all).filter(id => id !== 'person-3-rule-1')
            expect(rulesOf(runs)).toEqual(others.sort())
            expect(lost()).toMatchObject([{ ruleIds: ['person-3-rule-1'] }])
        })

        test('a notice that fails holds back no error', async () => {
            const { runAll, runs, notify, log, lost, attemptsOfBroken } = await startSlow({
                owners: () => people,
            })
            notify.notifyAdministrators.mockRejectedValue(new Error('no notice'))
            await runAll()
            expect(rulesOf(runs)).toEqual(idsOf(all).sort())
            expect(lost()).toEqual([])
            // Only the first job has the notice, and its other attempts write nothing
            expect(attemptsOfBroken.filter(count => count !== 1)).toEqual([null])
            expect(notify.notifyAdministrators).toHaveBeenCalledTimes(ATTEMPTS)
            const lines = log.error.mock.calls.map(([, text]) => text)
            expect(lines).toContain('the administrators were not told of a broken trigger')
        })

        test('the jobs end when nothing can be written', async () => {
            const { world, clock, runAll, runs, lost, brokenJobs } = await startSlow({
                owners: () => people,
            })
            world.beforeTransaction = key => {
                if (!key.startsWith('broken-trigger-of-')) return
                clock.now += 1_000
                throw new Error('the disk is full')
            }
            await runAll()
            expect(runs).toEqual([])
            expect(brokenJobs).toEqual([1, 0])
            expect(lost()).toMatchObject([{ records: ['c0'], error: 'Error', isStopped: true }])
        })
    })

    test('for one record, the other records of the job have their runs', async () => {
        const accepts = ({ id }: { id: string }) => (id === 'c0' ? hang() : true)
        const { runAll, runs } = await start([ofOrg('org-1')], { accepts }, ['c0', 'c1', 'c2'])
        await runAll()
        expect(runs.map(({ record_id, error }) => [record_id, error]).sort()).toEqual([
            ['c0', NOT_KNOWN],
            ['c1', null],
            ['c2', null],
        ])
    })

    test('for the record before, a record has all its tries', async () => {
        let asked = { c0: 0, c1: 0 }
        const accepts = ({ id }: { id: string }) => {
            const name = id as keyof typeof asked
            asked = { ...asked, [name]: asked[name] + 1 }
            if (name === 'c0' && asked.c0 <= 3) return hang()
            if (name === 'c1' && asked.c1 <= 1) return broken()
            return true
        }
        const { runAll, runs } = await start([ofOrg('org-1')], { accepts }, ['c0', 'c1'])
        await runAll()
        expect(runs.map(({ record_id, error }) => [record_id, error]).sort()).toEqual([
            ['c0', null],
            ['c1', null],
        ])
    })
})

describe('when the error cannot be written', () => {
    test('the other rules and the runs that wait start, and the log has the ids', async () => {
        const { world, runJob, runAll, runs, started, log } = await start(ofAda(30))
        world.fits = 25
        await runJob()
        world.beforeTransaction = key => {
            if (key === 'write-the-failed-run') throw new Error('too slow')
        }
        world.failing.add('ada-025')
        await runAll()
        const others = idsOf(ofAda(30)).filter(id => id !== 'ada-025')
        expect(runs.map(({ rule }) => rule)).toEqual(others)
        expect(started()).toEqual([others])
        expect(log.error).toHaveBeenLastCalledWith('automation.dispatch', expect.any(String), {
            trigger: 'stub:card-added',
            record: 'c0',
            ruleId: 'ada-025',
            error: 'Error',
        })
    })

    test.each(['before', 'after'])('a stop %s the write gives it one time', async at => {
        const { world, runAll, runs } = await start([ofOrg('org-1')], { fields: hang })
        const stop = (key: string, attempt: number) => {
            if (!key.startsWith('write-the-failed-run')) return
            if (attempt < ATTEMPTS) throw new Error('a stop')
        }
        if (at === 'before') world.beforeTransaction = stop
        else world.afterTransaction = stop
        await runAll()
        expect(runs).toMatchObject([{ rule: 'org-1', error: NOT_FINISHED }])
        expect(world.rules).toMatchObject([{ failed_runs: 1 }])
    })

    test('when the last attempt can make no job, the log has all that is lost', async () => {
        const { world, runJob, waiting, started, runs, log } = await start(ofAda(30))
        world.fits = 25
        await runJob()
        world.beforeTransaction = () => {
            throw new Error('the disk is full')
        }
        expect(await runJob()).toBeNull()
        expect(waiting).toEqual([])
        expect(started()).toEqual([])
        expect(log.error).toHaveBeenLastCalledWith('automation.dispatch', expect.any(String), {
            trigger: 'stub:card-added',
            records: ['c0'],
            waitingRuns: runs.map(({ id }) => id),
            error: 'Error',
        })
    })
})

// A stop ends the attempt at a commit: no code of the job runs after it, and the server counts the attempt
describe('when the server stops', () => {
    const rules = ofAda(60)
    const ids = idsOf(rules)

    /** The first job writes 25 runs. The run of the first rule of the next job cannot be written, so its tries end. */
    async function startParts() {
        const started = await start(rules)
        started.world.fits = 25
        started.world.failing.add('ada-025')
        return started
    }

    /** Each rule has one run, and the actions of those with a plan start one time each, in the order of the rules. */
    function expectEachOneTime({ runs, ran, started }: Awaited<ReturnType<typeof start>>) {
        expect(ran().sort()).toEqual(ids)
        const planned = runs.filter(({ error }) => error === null).map(({ rule }) => rule)
        expect(started().flat()).toEqual(planned.sort())
    }

    test.each([
        { at: 'before', attempts: [5] },
        { at: 'after', attempts: [5] },
        { at: 'before', attempts: [5, 6, 7] },
    ] as const)('$at a commit of the attempts $attempts of a job, no rule is lost', async ({
        at,
        attempts,
    }) => {
        const parts = await startParts()
        const left = new Set<number>(attempts)
        parts.world.stops = (_key, attempt) => (left.delete(attempt) ? at : undefined)
        await parts.runAll()
        expect(left.size).toBe(0)
        expectEachOneTime(parts)
    })

    test.each([
        'before',
        'after',
    ] as const)('%s the writes of the end, no rule is lost', async at => {
        const parts = await startParts()
        let isDone = false
        parts.world.stops = (key, attempt) => {
            if (isDone || attempt !== ATTEMPTS || key !== 'give-up-the-event') return
            isDone = true
            return at
        }
        await parts.runAll()
        expect(isDone).toBe(true)
        expectEachOneTime(parts)
    })

    test.each([
        'before',
        'after',
    ] as const)('%s any one commit, no rule is lost or done two times', async at => {
        for (let place = 1; ; place++) {
            const parts = await startParts()
            let commits = 0
            parts.world.stops = () => {
                commits += 1
                return commits === place ? at : undefined
            }
            await parts.runAll()
            if (commits < place) {
                // Each place had its stop
                expect(place).toBeGreaterThan(5)
                return
            }
            expectEachOneTime(parts)
        }
    })

    test('the writes of the end that fail two times are tried again', async () => {
        const parts = await startParts()
        let failures = 0
        parts.world.beforeTransaction = (key, attempt) => {
            if (key !== 'give-up-the-event' || attempt > ATTEMPTS + 1) return
            failures += 1
            throw new Error('the disk is full')
        }
        await parts.runAll()
        expect(failures).toBe(2)
        expectEachOneTime(parts)
    })
})

// With no rule any more, a job starts only the runs that wait for it, and no other attempt may start them again
describe('when the rules go away or come back between two attempts', () => {
    const ids = idsOf(ofAda(30))

    /** The first job wrote 25 runs, which wait for the job of the other five. */
    async function withWaiting() {
        const started = await start(ofAda(30))
        started.world.fits = 25
        await started.runJob()
        const removeAll = () => started.world.rules.splice(0)
        const firstPart = () => started.started().flat().slice(0, 25)
        return { ...started, removeAll, firstPart }
    }

    test('the runs that wait start one time when the rules go away after the runs of the job', async () => {
        const { world, runAll, started, removeAll, firstPart } = await withWaiting()
        let isDone = false
        world.stops = key => {
            if (isDone || key !== 'runs-of-change-0') return
            isDone = true
            removeAll()
            return 'after'
        }
        await runAll()
        expect(firstPart()).toEqual(ids.slice(0, 25))
        expect(started().flat()).toEqual(ids)
    })

    test('the runs that wait start one time when the rules go away after the end of the tries', async () => {
        const { world, runAll, started, removeAll } = await withWaiting()
        world.failing.add('ada-025')
        let isDone = false
        world.stops = key => {
            if (isDone || key !== 'give-up-the-event') return
            isDone = true
            removeAll()
            return 'after'
        }
        await runAll()
        expect(isDone).toBe(true)
        expect(started().flat()).toEqual(ids.slice(0, 25))
    })

    test('the runs that wait start one time when the rules come back after their start', async () => {
        const { world, runAll, started, removeAll } = await withWaiting()
        const rules = removeAll()
        let isDone = false
        world.stops = key => {
            if (isDone || key === 'give-up-the-event') return
            isDone = true
            world.rules.push(...rules)
            return 'after'
        }
        await runAll()
        expect(isDone).toBe(true)
        expect(started().flat()).toEqual(ids.slice(0, 25))
    })
})

describe('when the writes of the end fail each time', () => {
    test('the rule still has its error, and the log says it one time', async () => {
        const { world, runJob, runAll, runs, log } = await start(ofAda(30))
        world.fits = 25
        await runJob()
        world.failing.add('ada-025')
        world.beforeTransaction = key => {
            if (key === 'give-up-the-event') throw new Error('the disk is full')
        }
        expect(await runJob()).toBeNull()
        // The job of the error of the rule
        await runAll()
        const lines = log.error.mock.calls.map(([, text]) => text)
        expect(lines).toEqual([
            'the rules of an event could not start',
            'the rules of some events do not run',
        ])
        expect(runs).toHaveLength(26)
        expect(runs.at(-1)).toMatchObject({ rule: 'ada-025', error: TOO_SLOW })
    })
})
