import { type CallerDb, type Db, type RpcContext, rpc } from 'ferrobase:server'
import { callArguments } from '@tinycld/core/server/internal/automation/call-checks'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/**
 * The most rows of a collection in one write. The audit log writes an entry for each row in a `beforeCommit` hook, and
 * these hooks have 100 ms: a write of about 350 members can pass that. So a large group goes in parts.
 */
const PART = 100

/** A call ends after 10 s, and a part after 1 s. */
const MOST_MS = 5_000

/** The rows that go with a group. */
type OfGroup = 'group_members' | 'core/report_shares'

/** At most `PART` rows of the group, and one more when there are others. */
const rowsOf = (db: Pick<Db, 'find'>, collection: OfGroup, groupId: string) =>
    db.find(collection, { where: { group_id: { _eq: groupId } }, limit: PART + 1 })

const hasManyRows = async (db: Pick<Db, 'find'>, collection: OfGroup, groupId: string) =>
    (await rowsOf(db, collection, groupId)).length > PART

/** Deletes `PART` rows of the group, or none when the group has no more than that. It says if it deleted them. */
async function deletePart(tx: Pick<Db, 'find' | 'batch'>, collection: OfGroup, groupId: string) {
    const rows = await rowsOf(tx, collection, groupId)
    if (rows.length <= PART) return false
    await tx.batch(rows.slice(0, PART).map(({ id }) => ({ delete: collection, id })))
    return true
}

class TakenBack extends Error {}

/**
 * Throws the refusal of a delete of the group: of the rule, of a relation of a package, or of a `before` hook of a
 * package. It changes nothing. Without it, a group that cannot go would lose its members first.
 */
async function checkDelete(db: CallerDb, groupId: string): Promise<void> {
    try {
        await db.transaction(async tx => {
            await tx.delete('user_groups', groupId)
            // The `beforeCommit` hooks do not run, so the number of the members is no problem here
            throw new TakenBack()
        })
    } catch (error) {
        if (!(error instanceof TakenBack)) throw error
    }
}

/**
 * Deletes a group with its members and its shares of reports, with the rights of the caller. After `mostMs` it stops
 * between two parts: the group is then there with fewer members, and the next call goes on. `mostMs` is only for a test.
 */
export async function deleteGroupInParts(
    { db, admin }: Pick<RpcContext, 'db' | 'admin'>,
    groupId: string,
    mostMs = MOST_MS
): Promise<{ isDone: boolean }> {
    const end = Date.now() + mostMs
    // Full authority for the shares: it skips the rules of `core/report_shares`, which show a share only to the persons of
    // its report. It is safe: the caller gets no share, and none goes before `checkDelete` said that the caller can
    // delete the group, which takes each share of it anyway.
    const shares = admin.db
    const isLarge =
        (await hasManyRows(shares, 'core/report_shares', groupId)) ||
        (await hasManyRows(db, 'group_members', groupId))
    if (isLarge) await checkDelete(db, groupId)
    do {
        const hasMoreShares = await shares.transaction(tx =>
            deletePart(tx, 'core/report_shares', groupId)
        )
        if (hasMoreShares) continue
        const isDone = await db.transaction(async tx => {
            if (await deletePart(tx, 'group_members', groupId)) return false
            // The rows that are left go with it, also a member that came in the meantime
            await tx.delete('user_groups', groupId)
            return true
        })
        if (isDone) return { isDone }
    } while (Date.now() < end)
    return { isDone: false }
}

const argsSchema = z.object({ groupId: z.string() })

/** The client calls it again until `isDone`. A group that is gone is `not_found`. */
export const deleteGroup = rpc.define('core.deleteGroup', (args: { groupId: string }, ctx) =>
    deleteGroupInParts(ctx, callArguments(argsSchema, args).groupId)
)
