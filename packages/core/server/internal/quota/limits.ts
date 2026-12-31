// The limits of the organization. The operator gives them as settings of core. The limit of each user is a row that a
// manager saves.

import { config, type ReadDb } from 'ferrobase:server'
import { and, eq } from '@ferrobase/client/filter'
import {
    isStorageLimit,
    STORAGE_LIMIT,
} from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { fields } from '../../ferrobase-fields'

export type ServerLimit =
    | 'orgStorageLimitBytes'
    | 'maxUsers'
    | 'shareDownloadsPerLink'
    | 'shareDownloadsPerLinkPerDay'

/** A limit of the operator. 0 is "no limit", and so is a negative number. */
export function serverLimit(key: ServerLimit): number {
    const value = config.get(key)
    return typeof value === 'number' && value > 0 ? value : 0
}

const settings = fields['core/settings']

/** The storage limit of the organization in bytes, 0 is "no limit". */
export const orgStorageLimit = () => serverLimit('orgStorageLimitBytes')

/**
 * The storage limit of each user in bytes, 0 is "no limit". `db` needs full authority: a guest cannot read the row, and
 * would get no limit.
 */
export async function readUserStorageLimit(db: ReadDb): Promise<number> {
    const where = and(eq(settings.app, STORAGE_LIMIT.app), eq(settings.name, STORAGE_LIMIT.name))
    const [row] = await db.find('core/settings', { where, fields: ['value'], limit: 1 })
    const perUser = row ? row.value : 0
    // Only a write with no hook can store such a value. To read it as "no limit" would hide the fault.
    if (!isStorageLimit(perUser))
        throw new Error('the storage limit of a user is not a number of bytes')
    return perUser
}
