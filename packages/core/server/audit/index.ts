import { diffOf, snapshotOf } from '@tinycld/core/server/internal/audit/diff'

type Values = Readonly<Record<string, unknown>>

export interface AuditConfig<R = Record<string, unknown>> {
    /**
     * The field that names the record in the log. Several fields are joined with ":". By default it is the first of
     * `name`, `title`, `label` and `address` that has a value, and `[]` gives no label. The label never shows a
     * redacted field.
     */
    label?: (keyof R & string) | readonly (keyof R & string)[]
    /**
     * The fields whose values stay out of the log. Name each secret field and each field with a `read` rule: the log
     * does not know the rules, and each manager reads it.
     */
    redact?: readonly (keyof R & string)[]
    /** More fields to redact, for one record. An update asks for the old and for the new record, and hides both lists. */
    redactRecord?: (record: R) => readonly string[]
}

interface AuditRow {
    actor: string | null
    actor_name: string | null
    verb: string
    resource_type: string
    resource_id: string
    resource_label: string | null
    changes?: Record<string, unknown>
    snapshot?: Record<string, unknown>
    metadata?: Record<string, unknown>
    created: number
}

/** The part of a `db` with full authority that the log uses: `db` of a hook or a job, or `ctx.admin.db`. */
export interface AuditDb {
    get(collection: 'users', id: string): Promise<{ readonly name: string } | null>
    batch(
        operations: readonly {
            readonly create: 'core/audit_logs'
            readonly record: AuditRow
        }[]
    ): Promise<void>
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
            readonly user: { readonly id: string } | null
            readonly db: AuditDb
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

/** What the log says of a change, or null when no counted field changed. */
function contentOf({ record, old }: AuditChange, config: AuditConfig) {
    const redact = [record, old].flatMap(row => (row && config.redactRecord?.(row)) ?? [])
    redact.push(...(config.redact ?? []))
    const current = record ?? old
    if (current === null) return null
    const resource_label = labelOf(current, config, redact)
    if (old === null) return { verb: 'created', resource_label }
    if (record === null) {
        return { verb: 'deleted', resource_label, snapshot: snapshotOf(old, redact) }
    }
    const changes = diffOf(old, record, redact)
    return Object.keys(changes).length > 0 ? { verb: 'updated', resource_label, changes } : null
}

async function actorOf(db: AuditDb, actor: string | null) {
    const user = actor === null ? null : await db.get('users', actor)
    return { actor, actor_name: user?.name ?? null }
}

/**
 * Writes an entry in the log for each change of a record of `address` that a user makes. Call it in the server entry
 * of the package, after its other `beforeCommit` hooks: `auditCollection({ hooks }, 'widgets/parts', { redact: ['token'] })`.
 * The entry is in the transaction of the change, so there is no change without its entry. A write of a job or of an
 * `after` hook has no user, also through `db.as(user)`, and gives none: such code calls `auditEvent`.
 */
export function auditCollection(
    server: { hooks: AuditHooks },
    address: string,
    config: AuditConfig = {}
): void {
    server.hooks.beforeCommit(address, async ({ changes, user, db }) => {
        if (user === null) return
        const contents = changes.flatMap(change => {
            const content = contentOf(change, config)
            return content === null ? [] : [{ resource_id: change.id, ...content }]
        })
        if (contents.length === 0) return
        const shared = {
            ...(await actorOf(db, user.id)),
            resource_type: address,
            created: Date.now(),
        }
        await db.batch(
            contents.map(content => ({
                create: 'core/audit_logs',
                record: { ...shared, ...content },
            }))
        )
    })
}

/** Writes one entry, for a change with no user or for an event that is no change of a record. */
export async function auditEvent(
    db: AuditDb,
    event: {
        verb: string
        resourceType: string
        resourceId: string
        label?: string
        actor: string | null
        metadata?: Record<string, unknown>
    }
): Promise<void> {
    const record = {
        ...(await actorOf(db, event.actor)),
        verb: event.verb,
        resource_type: event.resourceType,
        resource_id: event.resourceId,
        resource_label: event.label ?? null,
        metadata: event.metadata,
        created: Date.now(),
    }
    await db.batch([{ create: 'core/audit_logs', record }])
}
