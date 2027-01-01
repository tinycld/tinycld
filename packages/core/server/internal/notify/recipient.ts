import type { AggregateDb, ReadDb } from 'ferrobase:server'
import { usersOfLevelNone } from '@tinycld/core/server/internal/level-none'
import { type Decision, decide } from '@tinycld/core/server/internal/notify/decide'
import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import type { NotificationKind, RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { offName, SWITCHES_APP } from '@tinycld/core/shared/internal/lib/notify/switches'

type Reads = Pick<AggregateDb, 'aggregate'>

/**
 * Those of the users who switched the type off. Ferrobase refuses more than 100 users in the `_in`, so it throws. It reads
 * no `value`: a user can write a large one, and a group with it would end the job.
 */
async function mutedOf(db: Reads, userIds: string[], type: string): Promise<Set<string>> {
    const groups = await db.aggregate('core/user_preferences', {
        where: {
            user: { _in: userIds },
            app: { _eq: SWITCHES_APP },
            name: { _eq: offName(type) },
        },
        groupBy: ['user'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    return new Set(groups.map(({ group }) => String(group[0])))
}

/** Whether the user switched the type off. It says nothing about the access, nor about a kind that has no switch. */
export async function isMuted(db: Reads, userId: string, type: string): Promise<boolean> {
    return (await mutedOf(db, [userId], type)).has(userId)
}

export interface Question {
    type: string
    userIds: string[]
    record: RecordRef | null
    /** False: `canRead` is not asked, and counts as yes. Only for a row that says nothing of the record. */
    asksRecord?: boolean
    /** The package whose data the text has, when it is not the one of the type. Its level `none` refuses too. */
    dataPackage?: string
}

/**
 * `decide` for each of the users, with the switches of now. It throws for more than 100 users: their switches come in one
 * read (`mutedOf`), because a read for each user is slow (docs/v1/notify-speed.md). `db` needs full authority.
 */
export async function decideFor(
    db: ReadDb & Reads,
    pkg: string,
    { type, userIds, record, asksRecord = true, dataPackage }: Question
): Promise<Map<string, Decision>> {
    const known = kindOf(pkg, type)
    const kind: NotificationKind | undefined =
        known?.access === 'record' && !asksRecord ? { ...known, access: 'self' } : known
    const readers = await activeUsers(db, { ids: userIds })
    const readerOf = new Map(readers.map(reader => [reader.id, reader]))
    const muted = await mutedOf(db, userIds, type)
    // With no row the kind decides, so a guest with no row still hears of a record that is shared with them
    const packages = dataPackage === undefined ? [pkg] : [pkg, dataPackage]
    const refused = await usersOfLevelNone(db, userIds, packages)
    const decisions = new Map<string, Decision>()
    for (const userId of userIds) {
        const decision = await decide({
            kind,
            reader: readerOf.get(userId) ?? null,
            isOff: muted.has(userId),
            record,
            db,
            isRefused: refused.has(userId),
        })
        decisions.set(userId, decision)
    }
    return decisions
}
