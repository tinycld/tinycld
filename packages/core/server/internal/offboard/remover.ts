import type { Tx } from 'ferrobase:server'

export const SERVER_MANAGER = 'the person who manages the server'

/**
 * Who can surely remove the account of `userId`. An owner removes neither another owner nor a person who manages the
 * server. To a member or a guest, `AccountAccessScreen.tsx` says "an owner or an admin". This text names only the
 * owner, who can remove each of them.
 */
export async function removerOf(userId: string, db: Tx) {
    const row = await db.get('users', userId, { fields: ['role', 'superuser'] })
    return row?.role === 'owner' || row?.superuser ? SERVER_MANAGER : 'an owner'
}
