// What the hook of a changed record does: it puts the changes that a rule waits for in jobs. It is in the transaction of
// the write and shares the 100 ms of all the hooks of the collection, so it reads as little as it can.

import type { Caller, Db, ReadDb } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { eventFields } from '@tinycld/core/server/internal/automation/checks'
import { cutText } from '@tinycld/core/server/internal/automation/cut-text'
import {
    type BoundTrigger,
    COLLECTION_OF_SIGN_IN,
} from '@tinycld/core/server/internal/automation/entries'
import type { Place } from '@tinycld/core/server/internal/automation/rule-groups'
import type { Notifications } from '@tinycld/core/server/internal/notify/bind'

/** The objects of `ferrobase:server` of core, and its delivery. The engine gets them, so that a test can give others. */
export interface EngineServer
    extends Pick<typeof import('ferrobase:server'), 'jobs' | 'kv' | 'log'> {
    notify: Pick<Notifications, 'notifyUsers' | 'notifyAdministrators'>
}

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
    /**
     * Only an `after` hook gives it: that hook can run again for the same commit. A `beforeCommit` hook runs in the
     * transaction of the write, so its jobs are there one time or not at all.
     */
    readonly commit?: { readonly seq: number; readonly db: Pick<Db, 'transaction'> }
}

export interface EventChange {
    id: string
    collection: string
    operation: Change['operation']
    /** The `eventFields` at the time of the event. Null for a change that is too large: the dispatch reads the row. */
    snapshot: Record<string, unknown> | null
    /** The fields that an update changed. */
    changed: string[]
    /** The last group of rules that an earlier job took for this change. This job goes on after it. */
    after?: Place
    /** The most rules that fit in one transaction, when an earlier job could not write more. */
    room?: number
    /** Only when `after` is inside the rules of a person. */
    cut?: {
        /** The runs that wait: the actions of a person go in the order of the rules, so one list starts them all. */
        runIds: string[]
        /** What the conditions of this person used of `OWNER_TIME`, in ms. */
        usedTime: number
    }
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
    /** The first job asked the package only for other changes, and it gave no answer. No third job comes. */
    isSecond?: true
}

/** The rule that wrote a record, and the depth of its run. */
export interface Mark {
    ruleId: string
    depth: number
}

export const DISPATCH_JOB = 'automation-dispatch'

const MAX_DEPTH = 3
/** A mark goes away after its transaction. This is for a server that stops before that. */
const MARK_TTL_MS = 10_000
/**
 * For what the hook of `users` needs when it runs again: its keys and the marks of its writes. Five attempts of
 * Ferrobase take a few minutes, but a hook that waits also runs again after the server was off. This covers seven days
 * off. It is not longer, because Ferrobase keeps the version of a deleted id for seven days, and a mark has the version
 * in its key.
 */
const AFTER_HOOK_TTL_MS = 7 * 24 * 60 * 60 * 1000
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

const marksStart = (collection: string) => `chain:${collection}:`

/**
 * Tells the hook of the write that a rule made it. Call it after the write, in its transaction. `version` is the
 * `_version` that the write gave the record. It gives the key of the mark.
 */
export async function markWrite(
    kv: EngineServer['kv'],
    { collection, id, version }: { collection: string; id: string; version: number },
    mark: Mark
): Promise<string> {
    // With the version, so that a later write does not replace a mark that the hook of `users` did not read yet
    const key = `${marksStart(collection)}${id}:${version}`
    const ttl = collection === COLLECTION_OF_SIGN_IN ? AFTER_HOOK_TTL_MS : MARK_TTL_MS
    await kv.set(key, mark, { ttl })
    return key
}

/**
 * True for the first run of an `after` hook that starts this trigger for this change. Call it in the transaction that
 * makes the jobs.
 *
 * The number of the commit names the change: a commit has one change of a record, and no other commit has the number.
 * So it also names a delete, which has no version, and a record that is made again with the same id.
 */
const isFirstStart = (kv: EngineServer['kv'], ref: string, id: string, seq: number) =>
    kv.set(`started:${ref}:${id}:${seq}`, true, { ifAbsent: true, ttl: AFTER_HOOK_TTL_MS })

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

const versionOf = (values: Values | null, none: number) => Number(values?._version ?? none)

/**
 * The marks of the changes, by the id of the record. One read gives up to 1,000 marks: a read for each record takes too
 * long for a write of many records. A mark counts only for the change that has its version: an earlier write ends below
 * it, and a later one starts from it.
 */
async function marksOf(collection: string, changes: readonly Change[], kv: EngineServer['kv']) {
    const start = marksStart(collection)
    const prefix = start + commonStart(changes.map(({ id }) => id))
    const stored = new Map<string, { version: number; mark: Mark }[]>()
    let after: string | null = null
    do {
        const page: Awaited<ReturnType<typeof kv.list<Mark>>> = await kv.list<Mark>({
            prefix,
            limit: MARKS_OF_READ,
            ...(after !== null && { after }),
        })
        for (const { key, value } of page) {
            const end = key.lastIndexOf(':')
            const id = key.slice(start.length, end)
            const ofRecord = stored.get(id) ?? []
            ofRecord.push({ version: Number(key.slice(end + 1)), mark: value })
            stored.set(id, ofRecord)
        }
        after = page.more ? page.cursor : null
    } while (after !== null)

    const marks = new Map<string, Mark>()
    for (const { operation, id, old, record } of changes) {
        // An action writes as a user, who can neither make nor delete a user. The marks of `users` stay for days, so
        // the open range of a create or a delete would find one of another write.
        if (collection === COLLECTION_OF_SIGN_IN && operation !== 'update') continue
        const from = versionOf(old, 0)
        // A deleted record has no version
        const to = versionOf(record, Number.POSITIVE_INFINITY)
        // One transaction is of one rule, so all the marks between the two are the same
        const found = stored.get(id)?.find(({ version }) => version > from && version <= to)
        if (found !== undefined) marks.set(id, found.mark)
    }
    return marks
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
    // The event belongs to the owner at this time. A later owner must not get its values, and a deleted record has none.
    const keys = eventFields(schema, trigger, entry.triggerParts.get(trigger.id))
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
    { changes, user, db, commit }: ChangeContext,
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

    const start = async ({ bound, changes }: (typeof waiting)[number]) => {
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

    if (commit === undefined) {
        for (const item of waiting) await start(item)
        return
    }
    // One transaction for all the triggers: a stop leaves all the jobs and their keys, or nothing
    await commit.db.transaction(async () => {
        for (const { bound, changes } of waiting) {
            const first: Change[] = []
            for (const change of changes) {
                if (await isFirstStart(kv, bound.ref, change.id, commit.seq)) first.push(change)
            }
            await start({ bound, changes: first })
        }
    })
}
