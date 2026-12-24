import type { ReadDb } from 'ferrobase:server'
import { type Decision, decide, isOff } from '@tinycld/core/server/internal/notify/decide'
import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import type { NotificationKind, RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'

/** The stored values by user. A user without one is not in it. At most 100 users. */
async function preferencesOf(
    db: Pick<ReadDb, 'find'>,
    userIds: string[]
): Promise<Map<string, unknown>> {
    const rows = await db.find('core/user_preferences', {
        where: {
            user: { _in: userIds },
            app: { _eq: 'notifications' },
            name: { _eq: 'preferences' },
        },
    })
    return new Map(rows.map(({ user, value }) => [user, value]))
}

/** Whether the user switched the type off. It says nothing about the access, nor about a kind that has no switch. */
export async function isMuted(
    db: Pick<ReadDb, 'find'>,
    userId: string,
    type: string
): Promise<boolean> {
    return isOff((await preferencesOf(db, [userId])).get(userId), type)
}

export interface Question {
    type: string
    userIds: string[]
    record: RecordRef | null
    /** False: `canRead` is not asked, and counts as yes. Only for a row that says nothing of the record. */
    asksRecord?: boolean
}

/**
 * `decide` for each of the users, with the stored values of now. At most 100 users: their values come in one read, because
 * a read for each user is slow (docs/v1/notify-speed.md). `db` needs full authority.
 */
export async function decideFor(
    db: ReadDb,
    pkg: string,
    { type, userIds, record, asksRecord = true }: Question
): Promise<Map<string, Decision>> {
    const known = kindOf(pkg, type)
    const kind: NotificationKind | undefined =
        known?.access === 'record' && !asksRecord ? { ...known, access: 'self' } : known
    const readers = await activeUsers(db, { ids: userIds })
    const readerOf = new Map(readers.map(reader => [reader.id, reader]))
    const preferences = await preferencesOf(db, userIds)
    const decisions = new Map<string, Decision>()
    for (const userId of userIds) {
        const decision = await decide({
            kind,
            reader: readerOf.get(userId) ?? null,
            preferences: preferences.get(userId),
            record,
            db,
        })
        decisions.set(userId, decision)
    }
    return decisions
}
