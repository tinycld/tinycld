import { type CallerDb, reject, rpc } from 'ferrobase:server'
import { typeNameOf } from '@tinycld/core/server/internal/audit/type-names'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

/** What the filters of the audit log offer. */
export interface AuditFacets {
    verbs: string[]
    /** The address of each collection, such as `core/labels`, and the words that its package gave for it. */
    resourceTypes: { type: string; name: string | null }[]
}

interface Value {
    value: string
}

// Each step reads the next value from the index that starts with the field. A `DISTINCT` would read the whole index, and
// the log only grows.
const readVerbs = (db: CallerDb) =>
    db.read(read => {
        const entries = read.table('core/audit_logs')
        return read.all<Value>(read.sql`
            WITH RECURSIVE found (value) AS (
                SELECT min(verb) FROM ${entries}
                UNION ALL
                SELECT (SELECT min(verb) FROM ${entries} WHERE verb > found.value)
                FROM found WHERE found.value IS NOT NULL
            )
            SELECT value FROM found WHERE value IS NOT NULL`)
    })

const readTypes = (db: CallerDb) =>
    db.read(read => {
        const entries = read.table('core/audit_logs')
        return read.all<Value>(read.sql`
            WITH RECURSIVE found (value) AS (
                SELECT min(resource_type) FROM ${entries}
                UNION ALL
                SELECT (SELECT min(resource_type) FROM ${entries} WHERE resource_type > found.value)
                FROM found WHERE found.value IS NOT NULL
            )
            SELECT value FROM found WHERE value IS NOT NULL`)
    })

const valuesOf = (rows: readonly Value[]) => rows.map(({ value }) => value)

/** The verbs and the types that the log has. Core has no list of them: each package writes its own. */
export const auditFacets = rpc.define(
    'core.auditFacets',
    async (_args: null, ctx): Promise<AuditFacets> => {
        // The read has the rules of the caller. Another caller would get two empty lists, which say that the log is empty.
        if (!MANAGERS.has(ctx.user.role)) {
            throw reject('not_allowed', 'Only an owner or an admin can read the audit log.')
        }
        return {
            verbs: valuesOf(await readVerbs(ctx.db)),
            resourceTypes: valuesOf(await readTypes(ctx.db)).map(type => ({
                type,
                name: typeNameOf(type),
            })),
        }
    },
    { scope: 'read' }
)
