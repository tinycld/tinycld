// What the hook of a changed record does: it puts the changes that a rule waits for in jobs. It is in the transaction of
// the write and shares the 100 ms of all the hooks of the collection, so it reads as little as it can.

import type { AggregateDb, Caller, Db } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { eventFields } from '@tinycld/core/server/internal/automation/checks'
import { cutText } from '@tinycld/core/server/internal/automation/cut-text'
import {
    type BoundTrigger,
    COLLECTION_OF_SIGN_IN,
} from '@tinycld/core/server/internal/automation/entries'
import {
    MAX_EVENTS_OF_WRITE,
    tooManyRecords,
} from '@tinycld/core/server/internal/automation/limits'
import { isTooLargeToRead } from '@tinycld/core/server/internal/automation/memory-cost'
import type { CoreTriggerParts } from '@tinycld/core/server/internal/automation/parts'
import type { Place } from '@tinycld/core/server/internal/automation/rule-groups'
import { countRules } from '@tinycld/core/server/internal/automation/rule-reads'
import type { Notifications } from '@tinycld/core/server/internal/notify/bind'

/** The objects of `ferrobase:server` of core, and its delivery. The engine gets them, so that a test can give others. */
export interface EngineServer
    extends Pick<typeof import('ferrobase:server'), 'jobs' | 'kv' | 'log' | 'reject'> {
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
    readonly db: AggregateDb
    /**
     * Only an `after` hook gives it: that hook can run again for the same commit. A `beforeCommit` hook runs in the
     * transaction of the write, so its jobs are there one time or not at all.
     */
    readonly commit?: { readonly seq: number; readonly db: Pick<Db, 'transaction'> }
}

/** What the earlier jobs did for a change. `prior`, `room`, `tooMany` and `cut` are there only with `after`. */
interface Progress {
    /** The last run of the last chain that an earlier job of the change made. The next chain starts after it. */
    prior?: string
    /** The last group of rules that an earlier job took for this change. This job goes on after it. */
    after?: Place
    /** The most rules that fit in one transaction, when an earlier job could not write more. */
    room?: number
    /** With so many rules, the server ended an earlier job, as for its memory. `room` stays below it. */
    tooMany?: number
    /** Only when `after` is inside the rules of a person. */
    cut?: {
        /** The runs that wait: the actions of a person go in the order of the rules, so one list starts them all. */
        runIds: string[]
        /** What the conditions of this person used of `OWNER_TIME`, in ms. */
        usedTime: number
    }
}

export interface EventChange extends Progress {
    id: string
    collection: string
    operation: Change['operation']
    /** The `eventFields` at the time of the event. Null for a change that is too large: the dispatch reads the row. */
    snapshot: Record<string, unknown> | null
    /** The fields that an update changed. */
    changed: string[]
    /**
     * Only for a record that is too large to read (`largeEvent`). `snapshot` then has all its fields, but one of
     * JSON or files only when the trigger or `owners` names it, and these fields have only the start of their text.
     */
    cutFields?: string[]
}

/** What all the events of one job have in common. */
interface EventFacts extends Pick<EventChange, 'collection' | 'operation' | 'cutFields'> {
    /** The names of the values, in their order in each `EventRow`. */
    keys: string[]
}

/** An `EventChange` without its `EventFacts`. `values` is null when the snapshot is. */
type EventRow = [id: string, values: unknown[] | null, changed?: string[], progress?: Progress]

export interface DispatchPayload {
    triggerRef: string
    /**
     * The JSON of a list of `EventRow`. Read it with `eventsOf`, and write it with `rowsText`. `jobs.enqueue` walks each
     * value of a payload in JS, which takes too long in the hook of a write of many records. A text is one value.
     */
    changes: string
    /**
     * Not in each event: `jobs.enqueue` takes most of the time of the hook, and its time grows with the bytes. Each job
     * that comes from a job of the hook has them too. So its events have the size that the hook made to fit.
     */
    facts: EventFacts
    /** How many rules came before, each of which started the next one. */
    depth: number
    /** The rule whose action made the change. It does not start itself. */
    sourceRule: string | null
    /**
     * When the record was written here, not a date of the record: an imported message of an old year is an event of now.
     * A rule that started to work later does not run for it. Not there in a job from before this field.
     */
    at?: number
    /** The first job asked the package only for other changes, and it gave no answer. No third job comes. */
    isSecond?: true
}

/** The rule that wrote a record, and the depth of its run. */
export interface Mark {
    ruleId: string
    depth: number
    /** The user that the write acted as. The audit log names this user. */
    owner?: string
}

export function eventsOf({ changes, facts }: Pick<DispatchPayload, 'changes' | 'facts'>) {
    const { keys, ...ofAll } = facts
    return (JSON.parse(changes) as EventRow[]).map((row): EventChange => {
        const [id, values, changed = [], progress] = row
        const snapshot =
            values && Object.fromEntries(keys.map((key, index) => [key, values[index]]))
        return { id, ...ofAll, snapshot, changed, ...progress }
    })
}

const eventRow = (id: string, values: unknown[] | null, changed: string[]): EventRow =>
    changed.length === 0 ? [id, values] : [id, values, changed]

/** The `changes` of a next job, for events that `eventsOf` gave with the same facts. */
export function rowsText(events: readonly EventChange[], { keys }: EventFacts): string {
    const rows = events.map((event): EventRow => {
        const { id, snapshot, changed, after, room, tooMany, cut, prior } = event
        const values = snapshot && keys.map(key => snapshot[key])
        if (after === undefined) return eventRow(id, values, changed)
        return [id, values, changed, { after, room, tooMany, cut, prior }]
    })
    return JSON.stringify(rows)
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
/** The pages of the read that all the records share, before each one has its own. */
const MOST_SHARED_PAGES = 2
// A payload has at most 256 KiB
const MAX_BYTES = 200 * 1024
const MAX_DELETED_TEXT = 8 * 1024
/** For the JSON values of an event that keeps only the starts of its texts. The texts get the rest of `MAX_BYTES`. */
const MAX_JSON_BYTES = 150 * 1024

const bytesOf = (text: string) => new TextEncoder().encode(text).length

/** The bytes that a JSON has in the payload, where it is a text. The hook has no time to count them for each event. */
const bytesInPayload = (json: string) => bytesOf(JSON.stringify(json))

/**
 * Whether the JSON surely has at most `MAX_BYTES` in the payload. A unit of a text has at most three bytes. A JSON has no
 * control character, so only a quote mark and a backslash become longer there: they are one byte, and become two.
 */
const surelyFits = (json: string) => json.length * 3 + 2 <= MAX_BYTES

/** A unit of a text has at least one byte, so a long JSON gets no copy only for its exact size. */
const fits = (json: string) =>
    surelyFits(json) || (json.length <= MAX_BYTES && bytesInPayload(json) <= MAX_BYTES)

/** The parts of one JSON value that `lengthOfTexts` looks at. The hook has no time to visit all the parts of each record. */
const MOST_PARTS = 50

/** The characters of the texts in the first parts of the value: never more than its JSON has. */
function lengthOfTexts(value: unknown): number {
    if (typeof value === 'string') return value.length
    if (!isObject(value)) return 0
    let length = 0
    const parts = firstPartsOf(value, MOST_PARTS)
    for (const part of parts) {
        if (typeof part === 'string') length += part.length
        else if (isObject(part)) parts.push(...firstPartsOf(part, MOST_PARTS - parts.length))
    }
    return length
}

function firstPartsOf(value: object, most: number): unknown[] {
    if (Array.isArray(value)) return value.slice(0, most)
    const values = value as Values
    return Object.keys(values)
        .slice(0, most)
        .map(key => values[key])
}

/**
 * Whether the texts alone make the JSON of the values longer than `max`. A copy of a text of some MiB takes many of the
 * 100 ms of the hook, so ask this before the JSON is made. Many small values can be longer too, with the answer false.
 */
const areLongerThan = (values: readonly unknown[], max: number) =>
    values.reduce<number>((sum, value) => sum + lengthOfTexts(value), 0) > max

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
    return trigger.watch.some(field => isChanged(old, record, field))
}

function isChanged(old: Values | null, record: Values | null, field: string) {
    const before = old?.[field]
    const after = record?.[field]
    // Most fields are the same value, and a write of many records has no time for a call for each one
    return before !== after && !isSame(before ?? null, after ?? null)
}

/** The start that all the ids have. For one id it is the full id. */
function commonStart(changes: readonly Pick<Change, 'id'>[]) {
    let first = changes[0]?.id ?? ''
    let last = first
    for (const { id } of changes) {
        if (id < first) first = id
        else if (id > last) last = id
    }
    let length = 0
    while (length < first.length && first[length] === last[length]) length += 1
    return first.slice(0, length)
}

const versionOf = (values: Values | null, none: number) => Number(values?._version ?? none)

/**
 * The stored marks of the records, by their ids. One read gives up to 1,000 marks: a read for each record takes longer
 * for a write of many records. But the marks of `users` stay for days, and the marks of other records with the same
 * start of the id can be more than the memory of a hook holds. So a caller that knows which versions a mark of each
 * record can have gives `versionsOf`, the newest first: then, after some pages, each record is read by these keys.
 */
async function storedMarks<T extends Pick<Change, 'id'>>(
    collection: string,
    records: readonly T[],
    kv: EngineServer['kv'],
    versionsOf?: (record: T) => number[]
) {
    const start = marksStart(collection)
    const stored = new Map<string, { version: number; mark: Mark }[]>()
    const add = (id: string, version: number, mark: Mark) => {
        const ofRecord = stored.get(id) ?? []
        ofRecord.push({ version, mark })
        stored.set(id, ofRecord)
    }
    const prefix = start + commonStart(records)
    let after: string | null = null
    const most = versionsOf === undefined ? Number.POSITIVE_INFINITY : MOST_SHARED_PAGES
    for (let pages = 0; pages < most; pages++) {
        const page: Awaited<ReturnType<typeof kv.list<Mark>>> = await kv.list<Mark>({
            prefix,
            limit: MARKS_OF_READ,
            ...(after !== null && { after }),
        })
        for (const { key, value } of page) {
            const end = key.lastIndexOf(':')
            add(key.slice(start.length, end), Number(key.slice(end + 1)), value)
        }
        if (!page.more) return stored
        after = page.cursor
    }
    stored.clear()
    // The loop ends here only with `versionsOf`
    await Promise.all(
        records.map(async record => {
            for (const version of versionsOf?.(record) ?? []) {
                const mark = await kv.get<Mark>(`${start}${record.id}:${version}`)
                if (mark === null) continue
                // One transaction is of one rule, so one mark is enough
                add(record.id, version, mark)
                return
            }
        })
    )
    return stored
}

/** The most writes of one record in the transaction of a change that `marksOf` reads one by one. */
const MOST_VERSIONS = 10

/** The versions that the transaction of the change gave the record. A hook can write it again after a rule did. */
function versionsOfChange({ old, record }: Pick<Change, 'old' | 'record'>) {
    const from = versionOf(old, 0)
    // A delete has the version after the last one of the record
    const to = versionOf(record, from + 1)
    return Array.from({ length: Math.min(to - from, MOST_VERSIONS) }, (_, index) => to - index)
}

/**
 * The marks of the changes, by the id of the record. A mark counts only for the change that has its version: an earlier
 * write ends below it, and a later one starts from it.
 */
export async function marksOf(
    collection: string,
    changes: readonly Omit<Change, 'operation'>[],
    kv: EngineServer['kv']
) {
    const stored = await storedMarks(collection, changes, kv, versionsOfChange)
    const marks = new Map<string, Mark>()
    if (stored.size === 0) return marks
    for (const { id, old, record } of changes) {
        // An action writes as a user, who can neither make nor delete a user. The marks of `users` stay for days, so
        // the open range of a create or a delete would find one of another write.
        if (collection === COLLECTION_OF_SIGN_IN && (old === null || record === null)) continue
        const from = versionOf(old, 0)
        // A deleted record has no version
        const to = versionOf(record, Number.POSITIVE_INFINITY)
        // One transaction is of one rule, so all the marks between the two are the same
        const found = stored.get(id)?.find(({ version }) => version > from && version <= to)
        if (found !== undefined) marks.set(id, found.mark)
    }
    return marks
}

type CauseOf = NonNullable<CoreTriggerParts['causeOf']>

/**
 * The marks of the writes that caused the changes, by the id of the change: of each cause, the mark with the highest
 * version, which is that of the newest write of a rule. An older one stays when the server stops before it deletes it.
 *
 * The hook cannot know the version of the cause now: a change has none, and core cannot read the record of a package. So
 * when server code writes the cause again while a mark of an earlier write is still there (at most `MARK_TTL_MS`), that
 * write counts as one of the rule: its rules are one step deeper, and that rule does not start.
 */
async function marksOfCauses(causeOf: CauseOf, changes: readonly Change[], kv: EngineServer['kv']) {
    const causes = changes.flatMap(({ id, record }) =>
        record === null ? [] : [{ change: id, ...causeOf(record) }]
    )
    const marks = new Map<string, Mark>()
    for (const collection of new Set(causes.map(cause => cause.collection))) {
        const ofCollection = causes.filter(cause => cause.collection === collection)
        const stored = await storedMarks(collection, ofCollection, kv)
        for (const { change, id } of ofCollection) {
            // The order of the keys is that of texts, in which 10 comes before 9
            const [newest] = (stored.get(id) ?? []).toSorted((a, b) => b.version - a.version)
            if (newest !== undefined) marks.set(change, newest.mark)
        }
    }
    return marks
}

const isObject = (value: unknown) => typeof value === 'object' && value !== null

/** The values with null for the largest JSON values, until the others leave room. Such a value has no start that is of use. */
function withoutLargest(values: readonly unknown[]): readonly unknown[] {
    const sizes = values.map(value => {
        if (!isObject(value)) return 0
        // Such a value goes in each case, so its exact size does not matter
        if (areLongerThan([value], MAX_JSON_BYTES)) return MAX_JSON_BYTES + 1
        const json = JSON.stringify(value)
        return json.length > MAX_JSON_BYTES ? json.length : bytesInPayload(json)
    })
    const largestFirst = [...sizes.keys()].sort((a, b) => (sizes[b] ?? 0) - (sizes[a] ?? 0))
    const dropped = new Set<number>()
    let total = sizes.reduce((sum, size) => sum + size, 0)
    for (const index of largestFirst) {
        if (total <= MAX_JSON_BYTES) break
        dropped.add(index)
        total -= sizes[index] ?? 0
    }
    return values.map((value, index) => (dropped.has(index) ? null : value))
}

/**
 * The event of a record that no job reads: a deleted one, or one that is too large. A long text loses its end, and gets a
 * sign there.
 */
function fittedText(id: string, given: readonly unknown[], changed: string[] = []): string {
    // A job that is too large would refuse the write
    const values = withoutLargest(given)
    const cutTo = (maxBytes: number) => {
        const cut = values.map(value => {
            if (typeof value !== 'string') return value
            const start = cutText(value, maxBytes)
            return start.length === value.length ? value : `${start}…`
        })
        return JSON.stringify(eventRow(id, cut, changed))
    }
    let limit = MAX_DELETED_TEXT
    let json = cutTo(limit)
    while (!fits(json) && limit > 1) {
        limit = Math.floor(limit / 2)
        json = cutTo(limit)
    }
    return json
}

/**
 * What makes the events of a trigger, each as the JSON of an `EventRow`. The facts of the schema are read one time, and
 * not for each record.
 */
function eventMaker(bound: BoundTrigger) {
    const { entry, trigger } = bound
    const { schema } = entry.parts
    const { collection, on } = trigger
    // The event belongs to the owner at this time. A later owner must not get its values, and a deleted record has none.
    const keys = eventFields(schema, trigger, entry.triggerParts.get(trigger.id))
    const fields = Object.keys(schema[collection]?.fields ?? {})
    const changedOf = (old: Values | null, values: Values) =>
        on === 'update' ? fields.filter(key => isChanged(old, values, key)) : []

    const rowOf = ({ id, record, old }: Change): string => {
        const values = record ?? old ?? {}
        const given = keys.map(key => values[key] ?? null)
        const changed = changedOf(old, values)
        if (on === 'delete') {
            if (areLongerThan(given, MAX_DELETED_TEXT)) return fittedText(id, given)
            const json = JSON.stringify(eventRow(id, given, changed))
            // So short that no text in it is too long
            return json.length * 3 <= MAX_DELETED_TEXT ? json : fittedText(id, given)
        }
        const json = areLongerThan(given, MAX_BYTES)
            ? null
            : JSON.stringify(eventRow(id, given, changed))
        return json !== null && fits(json) ? json : JSON.stringify(eventRow(id, null, changed))
    }
    // The operation is the one of the trigger for each change that it is for
    const facts: EventFacts = { collection, operation: on, keys }
    const eventOfLarge = ({ id, old }: Change, values: Values) =>
        largeEvent(bound, { id, changed: changedOf(old, values) }, values)
    return { facts, rowOf, eventOfLarge }
}

const listOf = (texts: readonly string[]) => `[${texts.join(',')}]`

/**
 * The fields of the event of a record that is too large to read: all that the functions of the package can need. `small`
 * is without each JSON value and each file.
 */
export function fieldsOfLarge({ entry, trigger }: BoundTrigger) {
    const { schema } = entry.parts
    const named = eventFields(schema, trigger, entry.triggerParts.get(trigger.id))
    const shapes = Object.entries(schema[trigger.collection]?.fields ?? {})
    const isSmall = (type: string) => type !== 'json' && type !== 'file'
    const keysOf = (isIn: (key: string, type: string) => boolean) =>
        shapes.filter(([key, { type }]) => isIn(key, type)).map(([key]) => key)
    return {
        all: keysOf((key, type) => named.includes(key) || isSmall(type)),
        small: keysOf((_, type) => isSmall(type)),
    }
}

/** What the job of a record that is too large to read gets. */
export function largeEvent(
    bound: BoundTrigger,
    { id, changed }: Pick<EventChange, 'id' | 'changed'>,
    values: Values
): Pick<DispatchPayload, 'changes' | 'facts'> {
    const { collection, on } = bound.trigger
    const keys = fieldsOfLarge(bound).all
    const given = keys.map(key => values[key] ?? null)
    const json = fittedText(id, given, changed)
    const [, kept] = JSON.parse(json) as EventRow
    const cutFields = keys.filter(
        (_, index) => typeof given[index] === 'string' && kept?.[index] !== given[index]
    )
    return { changes: listOf([json]), facts: { collection, operation: on, keys, cutFields } }
}

/** The lists with as many events as `MAX_BYTES` permits. */
function packedExactly(events: readonly string[]): string[] {
    const packs: string[] = []
    let pack: string[] = []
    let size = 0
    for (const json of events) {
        const bytes = bytesInPayload(json)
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

/**
 * The lists of changes, one for each job. They are few and long. The dispatch, which has more time, splits them.
 *
 * The count of the bytes in the payload takes as long as the events themselves. So a list first gets as many characters
 * as half of `MAX_BYTES`: in the payload a byte becomes two at most, so the bytes of the list are sufficient to know that
 * it fits. Only a list that possibly does not fit is counted event by event.
 */
function packed(events: readonly string[]): string[] {
    const packs: string[] = []
    let pack: string[] = []
    let length = 0
    const close = () => {
        const list = listOf(pack)
        if (bytesOf(list) * 2 + 2 <= MAX_BYTES) packs.push(list)
        else packs.push(...packedExactly(pack))
        pack = []
        length = 0
    }
    for (const json of events) {
        if (pack.length > 0 && (length + json.length + 2) * 2 > MAX_BYTES) close()
        pack.push(json)
        length += json.length + 1
    }
    if (pack.length > 0) close()
    return packs
}

/** The changes by the rule that made them. */
function chainsOf(changes: readonly Change[], marks: ReadonlyMap<string, Mark>) {
    if (marks.size === 0) return [{ mark: undefined, changes }]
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

/** The body of each hook that starts rules. `triggers` are those of one collection. */
export async function onChanges(
    triggers: readonly BoundTrigger[],
    { changes, user, db, commit }: ChangeContext,
    { jobs, kv, log, reject }: EngineServer
): Promise<void> {
    // A `beforeCommit` hook runs in the write. The `after` hook of `users` runs later, and nothing says when the write was
    const at = Date.now()
    const waiting: { bound: BoundTrigger; changes: Change[] }[] = []
    for (const bound of triggers) {
        const { ref, entry, trigger } = bound
        if (entry.waiting.has(trigger.id) && !entry.triggerParts.has(trigger.id)) continue
        if (!changes.some(change => isConcerned(bound, change))) continue
        // No rule itself: it can be of another person, and a large one would refuse the write
        const { org, personal } = await countRules(db, ref)
        if (org + personal === 0) continue
        waiting.push({ bound, changes: changes.filter(change => isConcerned(bound, change)) })
    }
    const [first] = waiting
    if (first === undefined) return

    // By the number and not by the time, so that a write has the same answer on each computer. A write that has its commit
    // cannot be refused, and an `after` hook gets one change
    const events = waiting.reduce((sum, item) => sum + item.changes.length, 0)
    if (commit === undefined && events > MAX_EVENTS_OF_WRITE) {
        const operations = waiting.map(({ bound }) => bound.trigger.on)
        const { collection } = first.bound.trigger
        throw reject('too_many_records', tooManyRecords(collection, events, operations))
    }

    // No rule makes the write of a person, so it needs no read of the marks
    const isOfPerson = user !== null && user.session.kind !== 'server'
    const marksOfWrite = () => {
        const { entry, trigger } = first.bound
        const all = waiting.flatMap(item => item.changes)
        const causeOf = entry.triggerParts.get(trigger.id)?.causeOf
        return causeOf ? marksOfCauses(causeOf, all, kv) : marksOf(trigger.collection, all, kv)
    }
    const marks = isOfPerson ? new Map<string, Mark>() : await marksOfWrite()

    // One answer for all the triggers, because it can take a copy of each text of the record
    const answers = new Map<Change, boolean>()
    const isTooLarge = (change: Change, record: Values) => {
        const answer = answers.get(change) ?? isTooLargeToRead(record)
        answers.set(change, answer)
        return answer
    }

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
            const { facts, rowOf, eventOfLarge } = eventMaker(bound)
            const enqueue = (events: Pick<DispatchPayload, 'changes' | 'facts'>) => {
                const payload = { triggerRef: bound.ref, ...events, depth, sourceRule, at }
                return jobs.enqueue(DISPATCH_JOB, payload satisfies DispatchPayload)
            }
            const rows: string[] = []
            for (const change of ofChain) {
                const { record } = change
                if (record === null || !isTooLarge(change, record)) rows.push(rowOf(change))
                else await enqueue(eventOfLarge(change, record))
            }
            for (const changes of packed(rows)) await enqueue({ changes, facts })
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
