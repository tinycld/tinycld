import type { ReadDb } from 'ferrobase:server'
import { cutLabel } from '@tinycld/core/server/internal/audit/cut'
import { diffOf, snapshotOf } from '@tinycld/core/server/internal/audit/diff'
import { ruleWritesOf } from '@tinycld/core/server/internal/audit/rule-writes'
import { addTypeName } from '@tinycld/core/server/internal/audit/type-names'

type Values = Readonly<Record<string, unknown>>

export interface AuditConfig<R = Record<string, unknown>> {
    /**
     * The field that names the record in the log. Several fields are joined with ":". By default it is the first of
     * `name`, `title`, `label` and `address` that has a value, and `[]` gives no label. The label never shows a
     * redacted field.
     */
    label?: (keyof R & string) | readonly (keyof R & string)[]
    /**
     * The fields whose values stay out of the log. Name each secret field, each field with a `read` rule, and each
     * private field of a row that a manager cannot read: the log does not know the rules, and each manager reads it.
     */
    redact?: readonly (keyof R & string)[]
    /** More fields to redact, for one record. An update asks for the old and for the new record, and hides both lists. */
    redactRecord?: (record: R) => readonly string[]
    /**
     * The json fields that can have a long text as their value. The log cuts a text after 2,000 characters, and in one of
     * these fields after 64 KiB, as each other JSON value.
     */
    jsonFields?: readonly (keyof R & string)[]
    /**
     * Makes the labels from other collections, in place of `label`: a row of two ids says nothing to a person. It gets
     * all records of one write, and gives a label for each one, in the same order. Read each collection one time for all
     * of them, with `findNamed`: the hooks of one write share their time. Each manager reads the label.
     */
    labelRecords?: (records: readonly R[], db: AuditHookDb) => Promise<readonly (string | null)[]>
    /** The words for the type in the audit log, such as "Access to an app". By default they come from the address. */
    typeName?: string
}

interface AuditRow {
    actor: string | null
    actor_name: string | null
    via?: string | null
    verb: string
    resource_type: string
    resource_id: string
    resource_label: string | null
    changes?: Record<string, unknown>
    snapshot?: Record<string, unknown>
    metadata?: Record<string, unknown> | null
    event_key?: string | null
    created: number
}

/** The part of a `db` with full authority that the log uses: `db` of a hook or a job, or `ctx.admin.db`. */
export interface AuditDb {
    get(
        collection: 'users',
        id: string,
        options: { readonly fields: readonly ['name'] }
    ): Promise<{ readonly name: string } | null>
    batch(
        operations: readonly {
            readonly create: 'core/audit_logs'
            readonly record: AuditRow
        }[]
    ): Promise<void>
}

type NamedCollection = 'users' | 'user_groups'

/** The `db` of a `beforeCommit` hook, as the log uses it. */
export interface AuditHookDb extends AuditDb, Pick<ReadDb, 'find'> {}

/** The server takes at most 100 values in one list of a filter. */
const MOST_IN_LIST = 100

/** The names of these users or groups by their ids. One that is gone is not in it. */
export async function findNamed(
    db: AuditHookDb,
    collection: NamedCollection,
    ids: readonly string[]
): Promise<ReadonlyMap<string, string>> {
    const all = [...new Set(ids)]
    const names = new Map<string, string>()
    for (let at = 0; at < all.length; at += MOST_IN_LIST) {
        const part = all.slice(at, at + MOST_IN_LIST)
        // Only the name: the row of a user can be large, and the hooks of one write share their time and memory
        const found = await db.find(collection, {
            where: { id: { _in: part } },
            fields: ['name'],
            limit: MOST_IN_LIST,
        })
        for (const { id, name } of found) names.set(id, name)
    }
    return names
}

interface AuditChange {
    readonly id: string
    readonly record: Values | null
    readonly old: Values | null
}

/** The part of `hooks` of `ferrobase:server` that the log uses. */
export interface AuditHooks {
    beforeCommit(
        address: string,
        run: (context: {
            readonly changes: readonly AuditChange[]
            readonly user: {
                readonly id: string
                readonly session: { readonly kind: string }
            } | null
            readonly db: AuditHookDb
        }) => Promise<void>
    ): void
}

const DEFAULT_LABELS = ['name', 'title', 'label', 'address']

const textOf = (value: unknown) =>
    value === null || value === undefined || typeof value === 'object' ? '' : String(value)

function labelOf(record: Values, { label }: AuditConfig, redact: readonly string[]) {
    const names = label === undefined ? DEFAULT_LABELS : [label].flat()
    const texts = names
        .filter(name => !redact.includes(name))
        .map(name => textOf(record[name]))
        .filter(text => text !== '')
    return (label === undefined ? texts[0] : texts.join(':')) || null
}

// A record has each field of its collection, also a null one. A wrong name in `redact` would put the secret in the log.
function checkNames(address: string, record: Values, names: readonly string[]) {
    const wrong = names.find(name => !Object.hasOwn(record, name))
    if (wrong !== undefined) {
        throw new Error(`the audit log of ${address} names "${wrong}", which is no field of it`)
    }
}

/** What the log says of a change, or null when no counted field changed. */
function contentOf(address: string, { record, old }: AuditChange, config: AuditConfig) {
    const redact = [record, old].flatMap(row => (row && config.redactRecord?.(row)) ?? [])
    redact.push(...(config.redact ?? []))
    const current = record ?? old
    if (current === null) return null
    const { jsonFields = [] } = config
    checkNames(address, current, [...redact, ...[config.label ?? []].flat(), ...jsonFields])
    const resource_label = cutLabel(labelOf(current, config, redact))
    if (old === null) return { verb: 'created', resource_label }
    if (record === null) {
        return { verb: 'deleted', resource_label, snapshot: snapshotOf(old, redact, jsonFields) }
    }
    const changes = diffOf(old, record, redact, jsonFields)
    return Object.keys(changes).length > 0 ? { verb: 'updated', resource_label, changes } : null
}

async function actorOf(db: AuditDb, actor: string | null) {
    if (actor === null) return { actor, actor_name: null }
    const user = await db.get('users', actor, { fields: ['name'] })
    // The relation refuses the id of a user who does not exist, and a job would then fail at each attempt. The empty name
    // tells the screen that there was a person: null is an event that no person started.
    return user === null ? { actor: null, actor_name: '' } : { actor, actor_name: user.name }
}

// The sessions in which another program or another person acts with the name of the user
const VIA = ['api_token', 'impersonation', 'package'] as const

/** How `session` acted for its user, for the log. Null for the session of the person, and for no session. */
export function viaOf(session: { readonly kind: string } | null): (typeof VIA)[number] | null {
    return VIA.find(via => via === session?.kind) ?? null
}

/**
 * Writes an entry in the log for each change of a record of `address` that a user makes. Call it in the server entry
 * of the package, after its other `beforeCommit` hooks: `auditCollection({ hooks }, 'widgets/parts', { redact: ['token'] })`.
 * The entry is in the transaction of the change, so there is no change without its entry. A write of a job or of an
 * `after` hook has no user, also through `db.as(user)`, and gives none: such code calls `auditEvent`. A write of a rule
 * action is the exception: its entry names the user of the write, with `via` `rule` and the id of the rule.
 */
export function auditCollection(
    server: { hooks: AuditHooks },
    address: string,
    config: AuditConfig = {}
): void {
    const { typeName, labelRecords } = config
    if (typeName !== undefined) addTypeName(address, typeName)
    server.hooks.beforeCommit(address, async ({ changes, user, db }) => {
        const ofRules = user === null ? await ruleWritesOf(address, changes) : null
        if (ofRules?.size === 0) return
        const contents = changes.flatMap(change => {
            const rule = ofRules?.get(change.id)
            if (ofRules !== null && rule === undefined) return []
            const content = contentOf(address, change, config)
            const record = change.record ?? change.old
            return content === null || record === null
                ? []
                : [{ record, rule, entry: { resource_id: change.id, ...content } }]
        })
        const [first] = contents
        if (first === undefined) return
        // One write is of one user: a transaction of an action is of one rule
        const actor = user?.id ?? first.rule?.owner ?? null
        const shared = {
            ...(await actorOf(db, actor)),
            via: user === null ? ('rule' as const) : viaOf(user.session),
            resource_type: address,
            created: Date.now(),
        }
        const labels = await labelRecords?.(
            contents.map(({ record }) => record),
            db
        )
        await db.batch(
            contents.map(({ entry, rule }, index) => ({
                create: 'core/audit_logs',
                record: {
                    ...shared,
                    ...entry,
                    ...(rule && { metadata: { rule: rule.rule } }),
                    ...(labels && { resource_label: cutLabel(labels[index] ?? null) }),
                },
            }))
        )
    })
}

/** The refusal of the unique index: the entry of this event is there. No other field gives this error. */
const isWritten = (error: unknown) =>
    error instanceof Error &&
    'code' in error &&
    error.code === 'conflict' &&
    'field' in error &&
    error.field === 'event_key'

/**
 * Writes one entry, for a change with no user or for an event that is no change of a record. A second call with the
 * same `key`, verb and resource writes nothing.
 */
export async function auditEvent(
    db: AuditDb,
    event: {
        /**
         * Names the event, because an `after` hook and a job can run again for it. In an `after` hook it is
         * `${record.id}:${seq}` with the `seq` of the context, in a job the id of the job. Do not use a value that a
         * client can choose: a client could then stop an entry. Managers read it, so put no secret in it. Null says that
         * the code of the caller does not run again, as in a route: then each call writes an entry.
         */
        key: string | null
        verb: string
        resourceType: string
        resourceId: string
        label?: string
        actor: string | null
        /**
         * How the actor acted: `viaOf` of the session of the route or of the hook. A job has no session, so it takes
         * the value from its payload. Null for the session of the person, and for an event that no session started.
         * `rule` is only for the entry of a rule action that your own code writes, with the rule id in `metadata.rule`.
         */
        via: ReturnType<typeof viaOf> | 'rule'
        /** Stored whole. Give it short values: the caller cuts a text that a user wrote. */
        metadata?: Record<string, unknown>
    }
): Promise<void> {
    const record = {
        ...(await actorOf(db, event.actor)),
        via: event.via,
        verb: event.verb,
        resource_type: event.resourceType,
        resource_id: event.resourceId,
        resource_label: cutLabel(event.label ?? null),
        // Ferrobase refuses `undefined` in a json field
        metadata: event.metadata ?? null,
        // Two events of one commit can have the same key. The JSON keeps the four texts apart.
        event_key:
            event.key === null
                ? null
                : JSON.stringify([event.resourceType, event.resourceId, event.verb, event.key]),
        created: Date.now(),
    }
    try {
        await db.batch([{ create: 'core/audit_logs', record }])
    } catch (error) {
        // The insert decides, and not a read before it: two runs can be at the same time
        if (!isWritten(error)) throw error
    }
}
