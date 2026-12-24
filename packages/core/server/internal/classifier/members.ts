// The users of a step, with the labels of each one.

import type { ReadDb, Rec } from 'ferrobase:server'
import { chunksOf } from '@tinycld/core/server/internal/classifier/chunks'
import type { ClassificationOptions } from '@tinycld/core/server/internal/classifier/entries'
import type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'

/** `scope` of the rows of the organization: `labels-guard.ts` writes it. */
const ORGANIZATION = 'organization'
/** The lists of one read. A read has its rows two times in the memory, and `labels-guard.ts` limits the rows of a list. */
const LISTS_AT_ONCE = 5

export type LabelsOf = (
    user: string,
    from: ClassificationOptions['labels']
) => readonly TaxonomyLabel[]

export async function readLabels(
    db: ReadDb,
    app: string,
    users: readonly string[]
): Promise<LabelsOf> {
    const byScope = new Map<string, TaxonomyLabel[]>()
    for (const scopes of chunksOf([ORGANIZATION, ...users], LISTS_AT_ONCE)) {
        const rows = await db.find('core/classifier_labels', {
            where: { app: { _eq: app }, scope: { _in: scopes } },
            orderBy: [
                { field: 'position', direction: 'asc' },
                { field: 'name', direction: 'asc' },
            ],
        })
        for (const scope of scopes) {
            byScope.set(scope, rows.filter(row => row.scope === scope).map(labelOf))
        }
    }
    const inScope = (scope: string) => byScope.get(scope) ?? []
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
