import type { BoundTrigger } from '@tinycld/core/server/internal/automation/entries'
import { MAX_EVENTS_OF_WRITE } from '@tinycld/core/server/internal/automation/limits'
import { MAX_ROW_READ } from '@tinycld/core/server/internal/automation/memory-cost'
import {
    type ChangeContext,
    type DispatchPayload,
    type EventChange,
    eventsOf,
    markWrite,
    onChanges,
    rowsText,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { AutomationParts, SchemaShape } from '@tinycld/core/server/internal/automation/parts'
import type { RecordTriggerDefBase } from '@tinycld/core/shared/lib/automation/types'
import { describe, expect, test, vi } from 'vitest'

const schema: SchemaShape = {
    'stub/cards': {
        fields: {
            title: { type: 'text' },
            points: { type: 'number' },
            owner: { type: 'relation', target: 'users' },
            pin: { type: 'text', hasReadRule: true },
            tags: { type: 'json' },
            scan: { type: 'file' },
        },
    },
}

type Trigger = RecordTriggerDefBase<string, string>
function bound(values: Partial<Trigger> = {}): BoundTrigger {
    const trigger: Trigger = {
        id: 'card-added',
        label: 'A card is added',
        collection: 'stub/cards',
        on: 'create',
        ...values,
    }
    const parts: AutomationParts = { server: {} as AutomationParts['server'], schema }
    return {
        ref: `stub:${trigger.id}`,
        trigger,
        entry: {
            pkg: 'stub',
            definitions: { triggers: [trigger] },
            parts,
            triggerParts: new Map(),
            waiting: new Set(),
            sends: {},
        },
    }
}

type Change = ChangeContext['changes'][number]
type Values = Record<string, unknown>
const created = (id: string, values: Values = {}): Change => ({
    operation: 'create',
    id,
    old: null,
    record: { id, title: 'a', ...values },
})
const manyCreated = (length: number, values?: Values) =>
    Array.from({ length }, (_, index) => created(`c${index}`, values))
const updated = (id: string, old: Values, record: Values): Change => ({
    operation: 'update',
    id,
    old: { id, ...old },
    record: { id, ...record },
})
const deleted = (id: string, old: Values): Change => ({
    operation: 'delete',
    id,
    old: { id, ...old },
    record: null,
})

const person: ChangeContext['user'] = {
    id: 'u',
    role: 'member',
    session: { kind: 'user', mfa: false, package: null, reason: null },
}

/** The objects of the server, with a store for `kv` and a list of the jobs. */
function fakeServer({ hasRule = true } = {}) {
    const store = new Map<string, unknown>()
    const payloads: (Omit<DispatchPayload, 'changes' | 'facts'> & { changes: EventChange[] })[] = []
    /** The bytes of each payload. */
    const sizes: number[] = []
    const aggregate = vi.fn(async () => (hasRule ? [{ group: ['org'], values: { count: 1 } }] : []))
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const kv = {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        set: vi.fn(async (key: string, value: unknown) => {
            store.set(key, value)
            return true
        }),
        delete: vi.fn(async (key: string) => store.delete(key)),
        list: vi.fn(async ({ prefix = '', after = '', limit = 1000 } = {}) => {
            const keys = [...store.keys()].filter(key => key.startsWith(prefix) && key > after)
            const page = keys.sort().slice(0, limit)
            const found = page.map(key => ({ key, value: store.get(key) }))
            return Object.assign(found, {
                more: keys.length > limit,
                cursor: page.at(-1) ?? null,
            })
        }),
    }
    const jobs = {
        enqueue: vi.fn(async (_name: string, payload: DispatchPayload) => {
            // The limit of the server for one payload
            const size = Buffer.byteLength(JSON.stringify(payload))
            expect(size).toBeLessThan(256 * 1024)
            sizes.push(size)
            const { facts, ...others } = payload
            const changes = eventsOf(payload)
            // The dispatch writes the events again for its next jobs, and they must not become longer
            expect(rowsText(changes, facts)).toBe(payload.changes)
            payloads.push({ ...others, changes })
            return 'job'
        }),
    }
    const reject = (reason: string, message: string) =>
        Object.assign(new Error(message), { reason })
    const server = { kv, jobs, log, reject } as unknown as Parameters<typeof onChanges>[2]
    const db = { aggregate } as unknown as ChangeContext['db']
    return { server, db, aggregate, kv, log, store, payloads, sizes }
}

async function run(
    changes: Change[],
    { triggers = [bound()], user = null as ChangeContext['user'], fake = fakeServer() } = {}
) {
    await onChanges(triggers, { changes, user, db: fake.db }, fake.server)
    return fake.payloads
}

const target = (id: string, version: number) => ({ collection: 'stub/cards', id, version })

describe('the chain of rules', () => {
    async function enqueued(mark: { ruleId: string; depth: number }, user: ChangeContext['user']) {
        const fake = fakeServer()
        await markWrite(fake.server.kv, target('c', 1), mark)
        await run([created('c')], { user, fake })
        return fake
    }

    test('a write of a rule is one step deeper', async () => {
        const { payloads } = await enqueued({ ruleId: 'a', depth: 2 }, null)
        expect(payloads).toMatchObject([{ depth: 3, sourceRule: 'a' }])
    })

    // A mention has no version of its comment. A mark of an earlier write stays when the server stopped before its delete
    test.each([
        [2, 3],
        [9, 10],
    ])('of the marks of a cause, %i and %i, the newest write counts', async (older, newer) => {
        const note = bound()
        const collection = 'stub/comments'
        note.entry.triggerParts.set(note.trigger.id, {
            causeOf: () => ({ collection, id: 'k' }),
        })
        const fake = fakeServer()
        const mark = (version: number, ruleId: string, depth: number) =>
            markWrite(fake.server.kv, { collection, id: 'k', version }, { ruleId, depth })
        await mark(older, 'old', 2)
        await mark(newer, 'new', 0)
        await run([created('c')], { triggers: [note], fake })
        expect(fake.payloads).toMatchObject([{ depth: 1, sourceRule: 'new' }])
    })

    test('a mark counts for its write only', async () => {
        const triggers = [bound({ id: 'x', on: 'update' })]
        const fake = fakeServer()
        await markWrite(fake.server.kv, target('c', 5), { ruleId: 'a', depth: 3 })
        const from = (version: number) =>
            updated('c', { title: 'a', _version: version }, { title: 'b', _version: version + 1 })
        // The write of the rule made the version 5, and the next write starts there
        await run([from(5)], { triggers, fake })
        expect(fake.payloads).toMatchObject([{ depth: 0, sourceRule: null }])
        await run([from(4)], { triggers, fake })
        expect(fake.payloads).toHaveLength(1)
        expect(fake.log.warn).toHaveBeenCalledTimes(1)
    })

    // The hook of `users` runs after the commit, when a later write can have its mark already
    test('a mark of a later write does not count, and each write finds its own', async () => {
        const triggers = [bound({ id: 'x', on: 'update' })]
        const fake = fakeServer()
        await markWrite(fake.server.kv, target('c', 6), { ruleId: 'a', depth: 0 })
        await markWrite(fake.server.kv, target('c', 10), { ruleId: 'b', depth: 1 })
        for (const version of [4, 5, 9]) {
            const change = updated(
                'c',
                { title: 'a', _version: version },
                { title: 'b', _version: version + 1 }
            )
            await run([change], { triggers, fake })
        }
        expect(fake.payloads).toMatchObject([
            { depth: 0, sourceRule: null },
            { depth: 1, sourceRule: 'a' },
            { depth: 2, sourceRule: 'b' },
        ])
    })

    // The marks of `users` stay for days, and the versions of an id go on after a delete
    test('a mark of `users` does not count for a user who is made or deleted', async () => {
        const fake = fakeServer()
        const user = (version: number) => ({ id: 'u', name: 'a', _version: version })
        for (const version of [2, 9]) {
            const write = { collection: 'users', id: 'u', version }
            await markWrite(fake.server.kv, write, { ruleId: 'a', depth: 0 })
        }
        for (const change of [
            { operation: 'create', id: 'u', old: null, record: user(4) },
            { operation: 'delete', id: 'u', old: user(5), record: null },
        ] as const) {
            const triggers = [bound({ id: 'x', collection: 'users', on: change.operation })]
            await run([change], { triggers, fake })
        }
        expect(fake.payloads).toMatchObject([
            { depth: 0, sourceRule: null },
            { depth: 0, sourceRule: null },
        ])
    })

    test('a write of many records makes few reads of the marks', async () => {
        const fake = fakeServer()
        const ids = Array.from({ length: MAX_EVENTS_OF_WRITE }, (_, index) => `c${index}`)
        // `kv.list` gives 1,000 marks for each read
        for (const id of ids.slice(0, 1500)) {
            await markWrite(fake.server.kv, target(id, 1), { ruleId: 'a', depth: 0 })
        }
        await run(
            ids.map(id => created(id)),
            { fake }
        )
        const { get, list, delete: remove } = fake.kv
        expect([get, list, remove].map(({ mock }) => mock.calls.length)).toEqual([0, 2, 0])
        const count = (depth: number) =>
            fake.payloads.filter(job => job.depth === depth).flatMap(job => job.changes).length
        expect([count(0), count(1)]).toEqual([MAX_EVENTS_OF_WRITE - 1500, 1500])
    })

    test('the chain ends at depth 3, with a warning', async () => {
        const { payloads, log } = await enqueued({ ruleId: 'a', depth: 3 }, null)
        expect(payloads).toEqual([])
        expect(log.warn).toHaveBeenCalledTimes(1)
    })

    test('a person who writes the row after the rule starts a new chain', async () => {
        const { payloads } = await enqueued({ ruleId: 'a', depth: 3 }, person)
        expect(payloads).toMatchObject([{ depth: 0, sourceRule: null }])
    })

    test('server code that acts for a person stays in the chain', async () => {
        const server = {
            ...person,
            session: { kind: 'server', mfa: false, package: null, reason: null },
        } as const
        const { payloads } = await enqueued({ ruleId: 'a', depth: 0 }, server)
        expect(payloads).toMatchObject([{ depth: 1, sourceRule: 'a' }])
    })

    test('one write with rows of two chains gives a job for each', async () => {
        const fake = fakeServer()
        await markWrite(fake.server.kv, target('c', 1), { ruleId: 'a', depth: 0 })
        await run([created('b'), created('c'), created('d')], { fake })
        const seen = fake.payloads.map(({ depth, changes }) => [depth, changes.map(c => c.id)])
        expect(seen).toEqual([
            [0, ['b', 'd']],
            [1, ['c']],
        ])
    })
})

describe('the reads of the hook', () => {
    test('none when no trigger concerns the change', async () => {
        const fake = fakeServer()
        const triggers = [bound({ id: 'x', on: 'delete' })]
        await run([created('c')], { triggers, fake })
        const watched = [bound({ id: 'x', on: 'update', watch: ['title'] })]
        const change = updated('c', { title: 'a', points: 1 }, { title: 'a', points: 2 })
        await run([change], { triggers: watched, fake })
        expect(fake.aggregate).not.toHaveBeenCalled()
        expect(fake.payloads).toEqual([])
    })

    test('one when no rule waits', async () => {
        const fake = fakeServer({ hasRule: false })
        await run([created('b'), created('c')], { fake })
        expect(fake.aggregate).toHaveBeenCalledTimes(1)
        expect(fake.aggregate).toHaveBeenCalledWith('core/rules', expect.anything())
        expect(fake.kv.list).not.toHaveBeenCalled()
        expect(fake.payloads).toEqual([])
    })
})

describe('a write of too many records', () => {
    const tooMany = MAX_EVENTS_OF_WRITE + 1
    const refusal = { reason: 'too_many_records' }

    const most = `The most is ${MAX_EVENTS_OF_WRITE} at one time.`
    const ofOther = 'A rule can be of another person.'
    const manyDeleted = Array.from({ length: tooMany }, (_, index) => deleted(`c${index}`, {}))
    const manyUpdated = manyDeleted.map(({ id }) => updated(id, { title: 'a' }, { title: 'b' }))

    test.each([
        ['create', manyCreated(tooMany), 'This write has', 'write'],
        ['update', manyUpdated, 'This write has', 'write'],
        ['delete', manyDeleted, 'This delete removes', 'delete'],
    ] as const)('is refused before the work, for a trigger on %s', async (on, changes, start, verb) => {
        const fake = fakeServer()
        const triggers = [bound({ id: 'x', on })]
        await expect(run([...changes], { triggers, fake })).rejects.toMatchObject({
            ...refusal,
            message: `${start} ${tooMany} records of stub/cards, and automation waits for them. ${most} Turn off the rules for them, or ${verb} the records in parts. ${ofOther}`,
        })
        expect(fake.kv.list).not.toHaveBeenCalled()
        expect(fake.payloads).toEqual([])
    })

    test('counts only the records that a rule waits for', async () => {
        await run(manyCreated(tooMany), { fake: fakeServer({ hasRule: false }) })
        const others = Array.from({ length: 10 }, (_, index) => deleted(`d${index}`, {}))
        const jobs = await run([...manyCreated(MAX_EVENTS_OF_WRITE), ...others])
        expect(jobs.flatMap(({ changes }) => changes)).toHaveLength(MAX_EVENTS_OF_WRITE)
    })

    test('counts a record one time for each trigger', async () => {
        const half = MAX_EVENTS_OF_WRITE / 2
        const message = (events: number) =>
            `This write makes ${events} events for the rules of stub/cards. ${most} Turn off the rules for them, or change fewer records at one time. ${ofOther}`
        const same = { triggers: [bound(), bound({ id: 'x' })] }
        await run(manyCreated(half), same)
        await expect(run(manyCreated(half + 1), same)).rejects.toMatchObject({
            ...refusal,
            message: message(tooMany + 1),
        })
        // One event for each record
        const mixed = { triggers: [bound(), bound({ id: 'x', on: 'delete' })] }
        const changes = [...manyCreated(half), ...manyDeleted.slice(0, half + 1)]
        await expect(run(changes, mixed)).rejects.toMatchObject({
            ...refusal,
            message: message(tooMany),
        })
    })
})

describe('the jobs', () => {
    test('have the changes that `watch` names, and the names of the changed fields', async () => {
        const triggers = [bound({ id: 'x', on: 'update', watch: ['title'] })]
        const payloads = await run(
            [
                updated('b', { title: 'a', points: 1 }, { title: 'a', points: 2 }),
                updated('c', { title: 'a', points: 1 }, { title: 'b', points: 2 }),
            ],
            { triggers }
        )
        expect(payloads).toMatchObject([
            { triggerRef: 'stub:x', changes: [{ id: 'c', changed: ['title', 'points'] }] },
        ])
    })

    test('have the declared fields only, and no json, file or hidden field', async () => {
        const values = { points: 1, owner: 'u', pin: 's', tags: ['t'], scan: 'f' }
        const [open] = await run([created('c', values)])
        expect(open?.changes[0]).toEqual({
            id: 'c',
            collection: 'stub/cards',
            operation: 'create',
            snapshot: { owner: 'u', points: 1, title: 'a' },
            changed: [],
        })
        const [named] = await run([created('c', values)], {
            triggers: [bound({ fields: ['title'] })],
        })
        // And the owner: the values must not go to a user who owns the record later
        expect(named?.changes[0]?.snapshot).toEqual({ title: 'a', owner: 'u' })
    })

    test.each<[string, Change]>([
        ['update', updated('c', { title: 'a', owner: 'o' }, { title: 'b', owner: 'u' })],
        ['delete', deleted('c', { title: 'b', owner: 'u', points: 1 })],
    ])('have the owner at the time of the %s', async (on, change) => {
        const triggers = [bound({ id: 'x', on: on as Trigger['on'], fields: ['title'] })]
        const [job] = await run([change], { triggers })
        expect(job?.changes[0]?.snapshot).toEqual({ title: 'b', owner: 'u' })
    })

    test('are few for a write of many records, and each has at most 200 KiB', async () => {
        const many = manyCreated(MAX_EVENTS_OF_WRITE)
        const fake = fakeServer()
        const jobs = await run(many, { fake })
        expect(jobs.length).toBeLessThan(20)
        expect(jobs.flatMap(({ changes }) => changes.map(({ id }) => id))).toEqual(
            many.map(({ id }) => id)
        )
        for (const size of fake.sizes) expect(size).toBeLessThan(200 * 1024)
        const large = ['a', 'b', 'c'].map(id => created(id, { title: 'é'.repeat(45 * 1024) }))
        expect((await run(large)).map(({ changes }) => changes.length)).toEqual([2, 1])
        // A quote mark takes four bytes in the payload
        const quotes = ['a', 'b', 'c'].map(id => created(id, { title: '"'.repeat(30 * 1024) }))
        expect((await run(quotes)).map(({ changes }) => changes.length)).toEqual([1, 1, 1])
    })

    test('a change that is too large alone goes with no snapshot', async () => {
        const [job] = await run([created('c', { title: 'x'.repeat(201 * 1024) })])
        expect(job?.changes).toMatchObject([{ id: 'c', snapshot: null }])
    })

    test('a text of a deleted record is cut to 8 KiB with a sign, and not inside a character', async () => {
        const triggers = [bound({ id: 'x', on: 'delete', fields: ['title'] })]
        const titleOf = async (title: string) => {
            const [job] = await run([deleted('c', { title })], { triggers })
            return job?.changes[0]?.snapshot?.title
        }
        expect(await titleOf('x'.repeat(9000))).toBe(`${'x'.repeat(8192)}…`)
        // Four bytes each, after one of one byte: the last one does not fit
        expect(await titleOf(`x${'😀'.repeat(3000)}`)).toBe(`x${'😀'.repeat(2047)}…`)
        expect(await titleOf('short')).toBe('short')
        expect(await titleOf('x'.repeat(8192))).toBe('x'.repeat(8192))
    })

    test('a deleted record with many long texts still fits in one job', async () => {
        const names = Array.from({ length: 40 }, (_, index) => `field_${index}`)
        const fields = Object.fromEntries(names.map(name => [name, { type: 'text' } as const]))
        const trigger = bound({ id: 'x', on: 'delete', fields: names })
        trigger.entry.parts = { ...trigger.entry.parts, schema: { 'stub/cards': { fields } } }
        const values = Object.fromEntries(names.map(name => [name, 'x'.repeat(9000)]))
        const [job] = await run([deleted('c', values)], { triggers: [trigger] })
        expect(JSON.stringify(job).length).toBeLessThan(200 * 1024)
        expect(Object.keys(job?.changes[0]?.snapshot ?? {})).toHaveLength(40)
    })

    test('a record that is too large to read has a job of its own, with the starts of its texts', async () => {
        const trigger = bound()
        const owners = { owners: () => [], ownerFields: ['tags'] }
        trigger.entry.triggerParts = new Map([[trigger.trigger.id, owners]])
        const large = { title: '漢'.repeat(MAX_ROW_READ / 8), points: 1, scan: ['file'] }
        const changes = [
            created('small', { title: 'a' }),
            created('large', { ...large, tags: ['x'] }),
            created('with a large list', { ...large, tags: Array(100_000).fill('x') }),
        ]
        const jobs = await run(changes, { triggers: [trigger] })
        const events = new Map(jobs.flatMap(job => job.changes).map(event => [event.id, event]))
        expect(jobs).toHaveLength(3)
        expect(events.get('small')?.cutFields).toBeUndefined()
        const title = expect.stringMatching(/^漢{2000,2730}…$/)
        const event = { cutFields: ['title'], snapshot: { title, points: 1, tags: ['x'] } }
        expect(events.get('large')).toMatchObject(event)
        expect(events.get('large')?.snapshot).not.toHaveProperty('scan')
        expect(events.get('with a large list')).toMatchObject({
            snapshot: { points: 1, tags: null },
        })
    })

    // A list of users beside a large value: `owners` must still find them
    test('only the largest JSON value is left out, when the others have room without it', async () => {
        const names = ['large', 'users', 'more']
        const fields = Object.fromEntries(names.map(name => [name, { type: 'json' } as const]))
        const list = (length: number) => Array(length).fill('x')
        const values = { large: list(100_000), users: ['ada'], more: list(10_000) }
        const start = async (values: Record<string, unknown>) => {
            const trigger = bound({ id: 'x', on: 'delete', fields: [] })
            const { parts } = trigger.entry
            trigger.entry.parts = { ...parts, schema: { 'stub/cards': { fields } } }
            trigger.entry.triggerParts = new Map([['x', { owners: () => [], ownerFields: names }]])
            const [job] = await run([deleted('c', values)], { triggers: [trigger] })
            return job?.changes[0]?.snapshot
        }
        expect(await start(values)).toEqual({ ...values, large: null })
        const two = { ...values, more: list(50_000) }
        expect(await start(two)).toEqual({ ...values, large: null, more: null })
    })

    test('have each value as the record has it', async () => {
        const hard = '"\\ \n\t\u0000\u001f\u007f\u2028 é € 😀 \ud800 {},[]:'
        for (const values of [
            { title: hard, points: -1.5e-7, owner: 'u' },
            { title: '', points: 0, owner: null },
            { title: 'a' },
        ]) {
            const snapshot = { points: null, owner: null, ...values }
            const changes = [
                { ...created(hard, values), changed: [] },
                { ...deleted(hard, values), changed: [] },
                {
                    ...updated(hard, { ...values, title: 'b', tags: [1] }, values),
                    changed: ['title', 'tags'],
                },
            ]
            for (const { changed, ...change } of changes) {
                const { id, operation } = change
                const triggers = [bound({ id: 'x', on: operation })]
                const [payload] = await run([change], { triggers })
                const event = { id, collection: 'stub/cards', operation, snapshot, changed }
                expect(payload?.changes).toEqual([event])
            }
        }
    })

    test.each([
        ['three bytes', '€'.repeat(60)],
        ['four bytes', '😀'.repeat(60)],
        ['quote marks', '"'.repeat(60)],
        ['quote marks and three bytes', '"€€'.repeat(20)],
        ['control characters', '\u0001'.repeat(60)],
        ['a letter', 'x'.repeat(60)],
    ])('have at most 200 KiB each, and each change one time in the order, for texts of %s', async (_name, title) => {
        const many = manyCreated(MAX_EVENTS_OF_WRITE, { title })
        const fake = fakeServer()
        const payloads = await run(many, { fake })
        // The facts of the trigger come on top of the 200 KiB
        expect(Math.max(...fake.sizes)).toBeLessThanOrEqual(201 * 1024)
        const events = payloads.flatMap(({ changes }) => changes)
        expect(events.map(({ id }) => id)).toEqual(many.map(({ id }) => id))
        expect(events.every(({ snapshot }) => snapshot?.title === title)).toBe(true)
    })

    // The cheap bound of the bytes does not decide these: three bytes for each unit is far above the true number, or near
    test.each([
        ['of one byte that fits', 'x'.repeat(199 * 1024), true],
        ['of one byte that does not fit', 'x'.repeat(200 * 1024), false],
        ['of three bytes that fits', '€'.repeat(66 * 1024), true],
        ['of three bytes that does not fit', '€'.repeat(67 * 1024), false],
        ['of quote marks that fits', '"'.repeat(49 * 1024), true],
        ['of quote marks that does not fit', '"'.repeat(50 * 1024), false],
        ['of control characters that fits', '\u0001'.repeat(28 * 1024), true],
        ['of control characters that does not fit', '\u0001'.repeat(29 * 1024), false],
    ])('a text %s', async (_name, title, isThere) => {
        const payloads = await run([created('b'), created('c', { title }), created('d')])
        const events = payloads.flatMap(({ changes }) => changes)
        expect(events.map(({ id }) => id)).toEqual(['b', 'c', 'd'])
        expect(events[1]?.snapshot?.title).toBe(isThere ? title : undefined)
    })

    test('a text of a deleted record that has 8 KiB in fewer characters', async () => {
        const triggers = [bound({ id: 'x', on: 'delete', fields: ['title'] })]
        const titleOf = async (title: string) => {
            const [payload] = await run([deleted('c', { title })], { triggers })
            return payload?.changes[0]?.snapshot?.title
        }
        expect(await titleOf('€'.repeat(2730))).toBe('€'.repeat(2730))
        expect(await titleOf('€'.repeat(2731))).toBe(`${'€'.repeat(2730)}…`)
    })

    test('a mark is found for each id, in any order of the ids', async () => {
        const fake = fakeServer()
        // The first two have the same start, and the last one is before them
        const ids = ['b1', 'b2', 'a1']
        for (const id of ids) {
            await markWrite(fake.server.kv, target(id, 1), { ruleId: id, depth: 0 })
        }
        await run(
            ids.map(id => created(id)),
            { fake }
        )
        const seen = fake.payloads.map(({ sourceRule, changes }) => [sourceRule, changes[0]?.id])
        expect(seen).toEqual(ids.map(id => [id, id]))
    })

    test('an object with the same content is no change', async () => {
        const values = (title: string) => ({ title, tags: [{ a: 1 }] })
        const change = updated('c', values('a'), values('b'))
        const triggers = [bound({ id: 'x', on: 'update' })]
        const [payload] = await run([change], { triggers })
        expect(payload?.changes).toMatchObject([{ id: 'c', changed: ['title'] }])
        const watched = [bound({ id: 'x', on: 'update', watch: ['tags'] })]
        expect(await run([change], { triggers: watched })).toEqual([])
    })

    test('none for a trigger that waits for its parts', async () => {
        const trigger = bound()
        trigger.entry.waiting = new Set(['card-added'])
        const fake = fakeServer()
        await run([created('c')], { triggers: [trigger], fake })
        expect(fake.aggregate).not.toHaveBeenCalled()
    })
})
