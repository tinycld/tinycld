// The labels of the records of a package: see "Labels" in CONVERSION.md.

import type { Address, BeforeCommitContext } from 'ferrobase:server'

/** The part of `hooks` of `ferrobase:server` that the labels use. */
export interface LabelHooks {
    beforeCommit(
        address: string,
        run: (context: Pick<BeforeCommitContext<Address>, 'changes' | 'db'>) => Promise<void>
    ): void
}

/** The server takes at most 100 values in one list of a filter. */
const MOST_IN_LIST = 100

/**
 * Call it one time for each collection whose records can have labels, at the top of the server entry of the package:
 *
 *     bindLabels({ hooks }, 'widgets/parts')
 *
 * The delete of a record then takes its label assignments away, those of each user, in the same transaction. It is also
 * so for a record that goes with its parent. An update does nothing, so a record in a trash keeps its labels.
 *
 * `core/label_assignments` names its record with two texts, so the database has no cascade for it.
 */
export function bindLabels({ hooks }: { hooks: LabelHooks }, collection: Address): void {
    hooks.beforeCommit(collection, async ({ changes, db }) => {
        const ids = changes.filter(change => change.operation === 'delete').map(change => change.id)
        for (let start = 0; start < ids.length; start += MOST_IN_LIST) {
            const assignments = await db.find('core/label_assignments', {
                // No limit: each assignment must go. Above 10,000 the delete of the records fails and nothing is lost
                where: {
                    collection: { _eq: collection },
                    record_id: { _in: ids.slice(start, start + MOST_IN_LIST) },
                },
                fields: ['id'],
            })
            if (assignments.length === 0) continue
            // With full authority, also the rows of other users. A derived delete: a row says only that a record, which
            // this transaction removes, had a label
            await db.batch(assignments.map(({ id }) => ({ delete: 'core/label_assignments', id })))
        }
    })
}
