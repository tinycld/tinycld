// How much the hook of a changed record copies. All the `beforeCommit` hooks of a collection have 100 ms of CPU time, and a
// slow server used them up with some copies of one long text. The number of the copied characters is the same on each
// computer. `long-text.test.ts` has the same texts with a real server.

import type { Entry } from '@tinycld/core/server/internal/automation/entries'
import { MAX_ROW_READ } from '@tinycld/core/server/internal/automation/memory-cost'
import {
    type ChangeContext,
    type DispatchPayload,
    type EngineServer,
    eventsOf,
    onChanges,
} from '@tinycld/core/server/internal/automation/on-changes'
import { afterEach, expect, test, vi } from 'vitest'

const COLLECTION = 'stub/notes'
type On = 'create' | 'update' | 'delete'

/** Triggers of one collection, and a rule waits for each. */
function triggersOf(on: On, count: number) {
    const text = { type: 'text' }
    const owner = { type: 'relation' }
    const fields = { title: text, body: text, owner, extra: { type: 'json' } }
    const triggerParts = new Map<string, object>()
    const entry = {
        parts: { schema: { [COLLECTION]: { fields } } },
        triggerParts,
        waiting: new Set(),
    } as unknown as Entry
    return Array.from({ length: count }, (_, index) => {
        const id = `note-${index}`
        triggerParts.set(id, { ownerFields: ['owner', 'extra'] })
        return {
            ref: `stub:${id}`,
            entry,
            trigger: { id, label: id, collection: COLLECTION, on },
        }
    })
}

/** Runs the hook for one record, and gives its events and the characters of the texts that it copied. */
async function run(on: On, body: string, triggers = 3, extra: unknown = null) {
    const row = { id: 'n1', _version: 1, title: 'a note', body, owner: 'ada', extra }
    const change = {
        operation: on,
        id: row.id,
        record: on === 'delete' ? null : row,
        old: on === 'create' ? null : { ...row, title: 'before' },
    }
    const payloads: DispatchPayload[] = []
    const context = {
        changes: [change],
        user: { id: 'ada', session: { kind: 'user' } },
        db: { aggregate: async () => [{ group: ['personal'], values: { count: 1 } }] },
    } as unknown as ChangeContext
    const server = {
        jobs: { enqueue: async (_: string, payload: DispatchPayload) => payloads.push(payload) },
    } as unknown as EngineServer

    let copied = 0
    const stringify = JSON.stringify
    vi.spyOn(JSON, 'stringify').mockImplementation((...args: Parameters<typeof stringify>) => {
        const json = stringify(...args)
        copied += json?.length ?? 0
        return json
    })
    const encode = TextEncoder.prototype.encode
    vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (
        this: TextEncoder,
        text = ''
    ) {
        copied += text.length
        return encode.call(this, text)
    })
    await onChanges(triggersOf(on, triggers), context, server)
    vi.restoreAllMocks()
    return { copied, events: payloads.flatMap(eventsOf) }
}

afterEach(() => void vi.restoreAllMocks())

const LONGEST = Math.floor(MAX_ROW_READ / 3) - 100
/** For the parts of the event that are not the long text. */
const REST = 100_000

test.each([
    'create',
    'update',
] as const)('a %s with the longest text copies it one time for all the triggers', async on => {
    const { copied, events } = await run(on, 'x'.repeat(LONGEST))
    expect(copied).toBeLessThan(LONGEST + REST)
    const changed = on === 'update' ? ['title'] : []
    // With no values, the job reads the row
    expect(events).toEqual(
        Array(3).fill(expect.objectContaining({ id: 'n1', snapshot: null, changed }))
    )
})

test('a text that is too long for a job is copied one time too, and each event has its start', async () => {
    const { copied, events } = await run('create', 'x'.repeat(LONGEST + 1_000))
    expect(copied).toBeLessThan(LONGEST + REST)
    expect(events).toHaveLength(3)
    for (const { snapshot, cutFields } of events) {
        expect(cutFields).toEqual(['body'])
        expect(snapshot).toMatchObject({ title: 'a note', body: expect.stringMatching(/^x+…$/) })
    }
})

test('a delete copies only the start of a long text', async () => {
    const { copied, events } = await run('delete', 'x'.repeat(LONGEST))
    expect(copied).toBeLessThan(REST)
    expect(events[0]?.snapshot).toMatchObject({ body: expect.stringMatching(/^x+…$/) })
})

// Nobody knows the length of many small values without their JSON, so each trigger makes it one time
const numbers = Array.from({ length: 400_000 }, (_, index) => index)
const larges = [
    { what: 'one long text', extra: { list: ['x'.repeat(4_000_000)] }, most: 0 },
    { what: 'many small values', extra: numbers, most: JSON.stringify(numbers).length },
]
test.each(larges)('a JSON value of $what gets no copy that is not necessary', async given => {
    const { copied, events } = await run('create', 'short', 3, given.extra)
    expect(copied).toBeLessThan(3 * given.most + REST)
    expect(events.map(({ snapshot }) => snapshot)).toEqual([null, null, null])
})

test.each(larges)('a delete with a JSON value of $what leaves only this value out', async given => {
    const { copied, events } = await run('delete', 'short', 1, given.extra)
    expect(copied).toBeLessThan(2 * given.most + REST)
    expect(events[0]?.snapshot).toMatchObject({ body: 'short', owner: 'ada', extra: null })
})

test('the longest text that fits stays in the event, and one with a character more does not', async () => {
    const rowWith = (body: string) => ['n1', ['a note', body, 'ada', null]]
    const bytesAround = Buffer.byteLength(JSON.stringify(JSON.stringify(rowWith(''))))
    const body = 'x'.repeat(200 * 1024 - bytesAround)
    const { events } = await run('create', body, 1)
    expect(events[0]?.snapshot).toEqual({ title: 'a note', body, owner: 'ada', extra: null })
    const { events: longer } = await run('create', `${body}x`, 1)
    expect(longer[0]?.snapshot).toBeNull()
})
