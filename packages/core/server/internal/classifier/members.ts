// The users of a step, with the labels of each one.

import type { ReadDb, Rec } from 'ferrobase:server'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import type { Role } from '@tinycld/core/server/internal/automation/parts'
import type { ClassificationOptions } from '@tinycld/core/server/internal/classifier/entries'
import type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'

const PERSONS: ReadonlySet<string> = new Set<Role>(['owner', 'admin', 'member'])
/** `scope` of the rows of the organization: `labels-guard.ts` writes it. */
const ORGANIZATION = 'organization'

/** Those of the users who can have a classification now: a guest reads no result. `db` needs full authority. */
export async function activeUsers(db: ReadDb, ids: readonly string[]): Promise<Actor[]> {
    const users = await db.find('users', { where: { id: { _in: ids } } })
    return users
        .filter(({ disabled, deleted, role }) => !disabled && !deleted && PERSONS.has(role ?? ''))
        .map(({ id, role }) => ({ id, role: role as Role }))
}

export type LabelsOf = (
    user: string,
    from: ClassificationOptions['labels']
) => readonly TaxonomyLabel[]

export async function readLabels(
    db: ReadDb,
    app: string,
    users: readonly string[]
): Promise<LabelsOf> {
    const rows = await db.find('core/classifier_labels', {
        where: {
            app: { _eq: app },
            _or: [{ scope: { _eq: ORGANIZATION } }, { scope: { _in: users } }],
        },
        orderBy: [
            { field: 'position', direction: 'asc' },
            { field: 'name', direction: 'asc' },
        ],
    })
    const byScope = Map.groupBy(rows, ({ scope }) => scope)
    const inScope = (scope: string) => (byScope.get(scope) ?? []).map(labelOf)
    return (user, from) => {
        const own = from === 'org' ? [] : inScope(user)
        return own.length > 0 || from === 'personal' ? own : inScope(ORGANIZATION)
    }
}

const labelOf = (row: Rec<'core/classifier_labels'>): TaxonomyLabel => ({
    id: row.id,
    label: row.label,
    name: row.name,
    assignWhen: row.assign_when,
    autoAction: row.auto_action ?? false,
})
