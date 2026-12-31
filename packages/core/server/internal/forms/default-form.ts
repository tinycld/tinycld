import type { Tx } from 'ferrobase:server'
import { keyFromLabel } from '@tinycld/core/shared/internal/lib/forms/builder/key'
import { defaultDefinitionFor, type FormHostDef } from '@tinycld/core/shared/lib/forms/host'

/**
 * The id of the default form of `host`. It writes only when the host has no default: it promotes the first form that is
 * not archived, or the first archived one, and it makes a form when the host has none.
 *
 * `db` must be in a transaction (the `db` of a hook, or the `tx` of `db.transaction`): else two callers at the same time
 * can each make a form. The forms are written with the rights of `db`.
 */
export async function ensureDefaultForm(db: Tx, host: FormHostDef): Promise<string> {
    const ofHost = { _eq: host.key }
    const [current] = await db.find('core/forms', {
        where: { host: ofHost, is_default: { _eq: true } },
        fields: ['id'],
        limit: 1,
    })
    if (current !== undefined) return current.id

    // `false` sorts first, so a form that is not archived wins
    const [first] = await db.find('core/forms', {
        where: { host: ofHost },
        orderBy: [
            { field: 'archived', direction: 'asc' },
            { field: 'position', direction: 'asc' },
            { field: 'id', direction: 'asc' },
        ],
        fields: ['id'],
        limit: 1,
    })
    if (first !== undefined) {
        await db.update('core/forms', first.id, { is_default: true, archived: false })
        return first.id
    }

    const made = await db.create('core/forms', {
        host: host.key,
        name: host.label,
        slug: keyFromLabel(host.label),
        definition: defaultDefinitionFor(host),
        is_default: true,
        archived: false,
        position: 0,
    })
    return made.id
}
