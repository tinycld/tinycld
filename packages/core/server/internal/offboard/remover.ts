import type { Tx } from 'ferrobase:server'

export const SERVER_MANAGER = 'the person who manages the server'

/**
 * Who can surely remove the account of `userId`. An owner removes neither another owner nor a person who manages the
 * server. `AccountAccessScreen.tsx` says the same.
 */
export async function removerOf(userId: string, db: Tx) {
    const row = await db.get('users', userId, { fields: ['role', 'superuser'] })
    return row?.role === 'owner' || row?.superuser ? SERVER_MANAGER : 'an owner'
}
