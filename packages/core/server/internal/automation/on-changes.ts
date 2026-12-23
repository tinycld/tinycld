// What the hook of a changed record does: it puts the changes that a rule waits for in jobs. It is in the transaction of
// the write and shares the 100 ms of all the hooks of the collection, so it reads as little as it can.

import type { Caller, ReadDb } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { exposedFields, ownerFieldOf } from '@tinycld/core/server/internal/automation/checks'
import type { BoundTrigger } from '@tinycld/core/server/internal/automation/entries'

/** The objects of `ferrobase:server` of core. The engine gets them, so that a test can give others. */
export type EngineServer = Pick<typeof import('ferrobase:server'), 'jobs' | 'kv' | 'log'>

type Values = Readonly<Record<string, unknown>>

/** One changed record: `record` is null for a delete, `old` is null for a create. */
interface Change {
    readonly operation: 'create' | 'update' | 'delete'
    readonly id: string
    readonly record: Values | null
    readonly old: Values | null
}

export interface ChangeContext {
    readonly changes: readonly Change[]
    readonly user: Caller | null
    readonly db: Pick<ReadDb, 'find'>
}

export interface EventChange {
    id: string
    collection: string
    operation: Change['operation']
    /** The declared fields at the time of the event. Null for a change that is too large: the dispatch reads the row. */
    snapshot: Record<string, unknown> | null
    /** The fields that an update changed. */
    changed: string[]
}

export interface DispatchPayload {
    triggerRef: string
    changes: EventChange[]
    /** How many rules came before, each of which started the next one. */
    depth: number
    /** The rule whose action made the change. It does not start itself. */
    sourceRule: string | null
}

/** The rule that wrote a record, and the depth of its run. */
interface Mark {
    ruleId: string
    depth: number
}

export const DISPATCH_JOB = 'automation-dispatch'

const MAX_DEPTH = 3
const MARK_TTL_MS = 10_000
const MAX_CHANGES = 50
// A payload has at most 256 KiB
const MAX_BYTES = 200 * 1024
const MAX_DELETED_TEXT = 8 * 1024

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

const markKey = (collection: string, id: string) => `chain:${collection}:${id}`

/** Tells the hook of the write that a rule makes it. Call it in the transaction of the write. */
export async function markWrite(
    kv: EngineServer['kv'],
    { collection, id }: { collection: string; id: string },
    mark: Mark
): Promise<void> {
    await kv.set(markKey(collection, id), mark, { ttl: MARK_TTL_MS })
}

function isConcerned({ trigger }: BoundTrigger, { operation, old, record }: Change) {
    if (trigger.on !== operation) return false
    if (operation !== 'update' || !trigger.watch?.length) return true
    return trigger.watch.some(field => !isSame(old?.[field] ?? null, record?.[field] ?? null))
}

/** The marks by the id of the record. Each one counts for one write only. */
async function takeMarks(collection: string, ids: Iterable<string>, kv: EngineServer['kv']) {
    const marks = new Map<string, Mark>()
    for (const id of new Set(ids)) {
        const key = markKey(collection, id)
        const mark = await kv.get<Mark>(key)
        if (mark === null) continue
        marks.set(id, mark)
        await kv.delete(key)
    }
    return marks
}

/** The start of the text that has at most `maxBytes` bytes of UTF-8. It never has half of a surrogate pair. */
function cutText(text: string, maxBytes: number) {
    // A unit of a text has at most three bytes
    if (text.length * 3 <= maxBytes) return text
    let bytes = 0
    let end = 0
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        if (code < 0x80) bytes += 1
        else if (code < 0x800) bytes += 2
        else bytes += code < 0x10000 ? 3 : 4
        if (bytes > maxBytes) return text.slice(0, end)
        end += char.length
    }
    return text
}

function withCutTexts(event: EventChange, maxBytes: number): EventChange {
    const snapshot = Object.entries(event.snapshot ?? {}).map(([key, value]) => [
        key,
        typeof value === 'string' ? cutText(value, maxBytes) : value,
    ])
    return { ...event, snapshot: Object.fromEntries(snapshot) }
}

function eventOf({ entry, trigger }: BoundTrigger, change: Change): EventChange {
    const { operation, id, old } = change
    const { schema } = entry.parts
    const record = change.record ?? old ?? {}
    const keys = exposedFields(schema, trigger).map(({ key }) => key)
    // No read can give the owner of a deleted record later
    const owner = operation === 'delete' ? ownerFieldOf(schema, trigger) : undefined
    if (owner !== undefined && !keys.includes(owner)) keys.push(owner)
    const fields = Object.keys(schema[trigger.collection]?.fields ?? {})
    const event: EventChange = {
        id,
        collection: trigger.collection,
        operation,
        snapshot: Object.fromEntries(keys.map(key => [key, record[key] ?? null])),
        changed:
            operation === 'update'
                ? fields.filter(key => !isSame(old?.[key] ?? null, record[key] ?? null))
                : [],
    }
    if (operation !== 'delete') {
        return bytesOf(event) > MAX_BYTES ? { ...event, snapshot: null } : event
    }
    let limit = MAX_DELETED_TEXT
    let cut = withCutTexts(event, limit)
    while (bytesOf(cut) > MAX_BYTES && limit > 1) {
        limit = Math.floor(limit / 2)
        cut = withCutTexts(event, limit)
    }
    return cut
}

function packed(events: readonly EventChange[]): EventChange[][] {
    const packs: EventChange[][] = []
    let pack: EventChange[] = []
    let size = 0
    for (const event of events) {
        const bytes = bytesOf(event)
        const isFull = pack.length === MAX_CHANGES || size + bytes > MAX_BYTES
        if (pack.length > 0 && isFull) {
            packs.push(pack)
            pack = []
            size = 0
        }
        pack.push(event)
        size += bytes
    }
    if (pack.length > 0) packs.push(pack)
    return packs
}

/** The changes by the rule that made them. */
function chainsOf(changes: readonly Change[], marks: ReadonlyMap<string, Mark>) {
    const chains = new Map<string, { mark: Mark | undefined; changes: Change[] }>()
    for (const change of changes) {
        const mark = marks.get(change.id)
        const key = mark === undefined ? '' : `${mark.depth}:${mark.ruleId}`
        const chain = chains.get(key) ?? { mark, changes: [] }
        chain.changes.push(change)
        chains.set(key, chain)
    }
    return chains.values()
}

/** The body of each hook that the entries bind. `triggers` are those of one collection. */
export async function onChanges(
    triggers: readonly BoundTrigger[],
    { changes, user, db }: ChangeContext,
    { jobs, kv, log }: EngineServer
): Promise<void> {
    const waiting: { bound: BoundTrigger; changes: Change[] }[] = []
    for (const bound of triggers) {
        const { ref, entry, trigger } = bound
        if (entry.waiting.has(trigger.id) && !entry.triggerParts.has(trigger.id)) continue
        const concerned = changes.filter(change => isConcerned(bound, change))
        if (concerned.length === 0) continue
        const [rule] = await db.find('core/rules', {
            where: { _and: [{ trigger_ref: { _eq: ref } }, { enabled: { _eq: true } }] },
            limit: 1,
        })
        if (rule !== undefined) waiting.push({ bound, changes: concerned })
    }
    const [first] = waiting
    if (first === undefined) return

    // The write of a person starts a new chain, also on a record that a rule wrote. Then no mark is read: a person can
    // write many records at one time, and an unread mark ends by itself.
    const isOfPerson = user !== null && user.session.kind !== 'server'
    const ids = waiting.flatMap(item => item.changes.map(({ id }) => id))
    const marks = isOfPerson
        ? new Map<string, Mark>()
        : await takeMarks(first.bound.trigger.collection, ids, kv)

    for (const { bound, changes } of waiting) {
        for (const { mark, changes: ofChain } of chainsOf(changes, marks)) {
            const depth = mark === undefined ? 0 : mark.depth + 1
            const sourceRule = mark?.ruleId ?? null
            if (depth > MAX_DEPTH) {
                log.warn('automation.chain', 'rules start each other: the chain ends here', {
                    ruleId: sourceRule,
                    trigger: bound.ref,
                    records: ofChain.length,
                })
                continue
            }
            for (const pack of packed(ofChain.map(change => eventOf(bound, change)))) {
                const payload: DispatchPayload = {
                    triggerRef: bound.ref,
                    changes: pack,
                    depth,
                    sourceRule,
                }
                await jobs.enqueue(DISPATCH_JOB, payload)
            }
        }
    }
}
