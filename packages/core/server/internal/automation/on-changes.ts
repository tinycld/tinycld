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
    /**
     * The JSON of a list of `EventChange`. `jobs.enqueue` walks each value of a payload in JS, which takes too long in
     * the hook of a write of many records. A text is one value.
     */
    changes: string
    /** How many rules came before, each of which started the next one. */
    depth: number
    /** The rule whose action made the change. It does not start itself. */
    sourceRule: string | null
}

/** The rule that wrote a record, and the depth of its run. */
export interface Mark {
    ruleId: string
    depth: number
}

/** `version` is the `_version` that the write gave the record. */
type StoredMark = Mark & { version: number }

export const DISPATCH_JOB = 'automation-dispatch'

const MAX_DEPTH = 3
// The hook of `users` reads the mark after the commit
const MARK_TTL_MS = 10_000
// The most that `kv.list` gives
const MARKS_OF_READ = 1000
// A payload has at most 256 KiB
const MAX_BYTES = 200 * 1024
const MAX_DELETED_TEXT = 8 * 1024

/** An event as JSON, and the bytes that it has in the payload, where the JSON is a text. */
interface EventText {
    json: string
    bytes: number
}

function textOf(event: EventChange): EventText {
    const json = JSON.stringify(event)
    return { json, bytes: new TextEncoder().encode(JSON.stringify(json)).length }
}

const markKey = (collection: string, id: string) => `chain:${collection}:${id}`

/** Tells the hook of the write that a rule made it. Call it after the write, in its transaction. */
export async function markWrite(
    kv: EngineServer['kv'],
    { collection, id, version }: { collection: string; id: string; version: number },
    mark: Mark
): Promise<void> {
    const stored: StoredMark = { ...mark, version }
    await kv.set(markKey(collection, id), stored, { ttl: MARK_TTL_MS })
}

function isConcerned({ trigger }: BoundTrigger, { operation, old, record }: Change) {
    if (trigger.on !== operation) return false
    if (operation !== 'update' || !trigger.watch?.length) return true
    return trigger.watch.some(field => !isSame(old?.[field] ?? null, record?.[field] ?? null))
}

/** The start that all the ids have. For one id it is the full id. */
function commonStart(ids: readonly string[]) {
    const sorted = ids.toSorted()
    const [first = '', last = ''] = [sorted[0], sorted.at(-1)]
    let length = 0
    while (length < first.length && first[length] === last[length]) length += 1
    return first.slice(0, length)
}

/**
 * The marks of the changes, by the id of the record. One read gives up to 1,000 marks: a read for each record takes too
 * long for a write of many records. A mark counts only for the transaction that set it: a later write starts from a
 * version that is not older than the one of the mark. So an unread mark hides no event, and ends by itself.
 */
async function marksOf(collection: string, changes: readonly Change[], kv: EngineServer['kv']) {
    const start = markKey(collection, '')
    const prefix = start + commonStart(changes.map(({ id }) => id))
    const stored = new Map<string, StoredMark>()
    let after: string | null = null
    do {
        const page: Awaited<ReturnType<typeof kv.list<StoredMark>>> = await kv.list<StoredMark>({
            prefix,
            limit: MARKS_OF_READ,
            ...(after !== null && { after }),
        })
        for (const { key, value } of page) stored.set(key.slice(start.length), value)
        after = page.more ? page.cursor : null
    } while (after !== null)

    const marks = new Map<string, Mark>()
    for (const { id, old } of changes) {
        const mark = stored.get(id)
        if (mark !== undefined && mark.version > Number(old?._version ?? 0)) marks.set(id, mark)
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

/** The event of a deleted record. No read can give its values later, so a long text loses its end. */
function fittedText(event: EventChange): EventText {
    let limit = MAX_DELETED_TEXT
    let text = textOf(withCutTexts(event, limit))
    while (text.bytes > MAX_BYTES && limit > 1) {
        limit = Math.floor(limit / 2)
        text = textOf(withCutTexts(event, limit))
    }
    return text
}

/** What makes the events of a trigger. The facts of the schema are read one time, and not for each record. */
function eventMaker({ entry, trigger }: BoundTrigger) {
    const { schema } = entry.parts
    const { collection } = trigger
    const keys = exposedFields(schema, trigger).map(({ key }) => key)
    // The event belongs to the owner at this time. A later owner must not get its values, and a deleted record has none.
    const owner = ownerFieldOf(schema, trigger)
    if (owner !== undefined && !keys.includes(owner)) keys.push(owner)
    const fields = Object.keys(schema[collection]?.fields ?? {})

    return ({ operation, id, record, old }: Change): EventText => {
        const values = record ?? old ?? {}
        const snapshot: Record<string, unknown> = {}
        for (const key of keys) snapshot[key] = values[key] ?? null
        const changed =
            operation === 'update'
                ? fields.filter(key => !isSame(old?.[key] ?? null, values[key] ?? null))
                : []
        const event: EventChange = { id, collection, operation, snapshot, changed }
        if (operation === 'delete') return fittedText(event)
        const text = textOf(event)
        return text.bytes <= MAX_BYTES ? text : textOf({ ...event, snapshot: null })
    }
}

const listOf = (texts: readonly string[]) => `[${texts.join(',')}]`

/** The lists of changes, one for each job. They are few and long. The dispatch, which has more time, splits them. */
function packed(events: readonly EventText[]): string[] {
    const packs: string[] = []
    let pack: string[] = []
    let size = 0
    for (const { json, bytes } of events) {
        if (pack.length > 0 && size + bytes > MAX_BYTES) {
            packs.push(listOf(pack))
            pack = []
            size = 0
        }
        pack.push(json)
        size += bytes
    }
    if (pack.length > 0) packs.push(listOf(pack))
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

    // No rule makes the write of a person, so it needs no read of the marks
    const isOfPerson = user !== null && user.session.kind !== 'server'
    const marks = isOfPerson
        ? new Map<string, Mark>()
        : await marksOf(
              first.bound.trigger.collection,
              waiting.flatMap(item => item.changes),
              kv
          )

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
            for (const pack of packed(ofChain.map(eventMaker(bound)))) {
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
