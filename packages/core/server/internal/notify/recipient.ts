import type { ReadDb } from 'ferrobase:server'
import { type Decision, decide, isOff } from '@tinycld/core/server/internal/notify/decide'
import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'

async function preferencesOf(db: Pick<ReadDb, 'find'>, userId: string): Promise<unknown> {
    const [row] = await db.find('core/user_preferences', {
        where: {
            user: { _eq: userId },
            app: { _eq: 'notifications' },
            name: { _eq: 'preferences' },
        },
        limit: 1,
    })
    return row?.value
}

/** Whether the user switched the type off. It says nothing about the access, nor about a kind that has no switch. */
export async function isMuted(
    db: Pick<ReadDb, 'find'>,
    userId: string,
    type: string
): Promise<boolean> {
    return isOff(await preferencesOf(db, userId), type)
}

/** `decide` with the stored values of now. `db` needs full authority. */
export async function decideFor(
    db: ReadDb,
    pkg: string,
    { type, userId, record }: { type: string; userId: string; record: RecordRef | null }
): Promise<Decision> {
    const [reader = null] = await activeUsers(db, { ids: [userId] })
    return decide({
        kind: kindOf(pkg, type),
        reader,
        preferences: await preferencesOf(db, userId),
        record,
        db,
    })
}
