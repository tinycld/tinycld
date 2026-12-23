// What a client learns about the limits, so that it can refuse early. The check of each write stays the authority.
import { reject, rpc } from 'ferrobase:server'
import { orgStorageLimit, readUserStorageLimit, serverLimit } from './limits'
import { readUsed } from './used'

export type StorageHeadroom =
    | { limited: false }
    | { limited: true; availableBytes: number; scope: 'organization' | 'user' }

export const storageHeadroom = rpc.define(
    'core.storageHeadroom',
    async (_args: null, ctx): Promise<StorageHeadroom> => {
        // Full authority: a member cannot read the counters of the organization, and a guest cannot read the limit of a
        // user. It is safe: the answer has only a number of free bytes, of the caller or with the scope
        // `organization` of the organization, and not a limit or a use.
        const { db } = ctx.admin
        const perOrg = orgStorageLimit()
        const perUser = await readUserStorageLimit(db)
        const free = async (limit: number, user: string | null) =>
            Math.max(0, limit - (await readUsed(user, db)))
        const org = perOrg === 0 ? null : await free(perOrg, null)
        const own = perUser === 0 ? null : await free(perUser, ctx.user.id)
        // The check of a write asks the organization first, so a tie is of the organization
        if (own !== null && (org === null || own < org)) {
            return { limited: true, availableBytes: own, scope: 'user' }
        }
        if (org === null) return { limited: false }
        return { limited: true, availableBytes: org, scope: 'organization' }
    },
    { scope: 'read' }
)

const SEES_SEATS: ReadonlySet<string> = new Set(['owner', 'admin', 'member'])

export const seatLimit = rpc.define(
    'core.seatLimit',
    (_args: null, { user }) => {
        if (!SEES_SEATS.has(user.role)) {
            throw reject('not_allowed', 'A guest cannot see the seats.')
        }
        return { limit: serverLimit('maxUsers') }
    },
    { scope: 'read' }
)
