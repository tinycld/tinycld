// The number that the dialogs show before a removal with no new owner. A call of its own, and not the dry run of the
// removal: that one needs a fresh sign-in, does all the work of the removal and holds the writer for it.
import { reject, rpc, type Tx } from 'ferrobase:server'
import { callArguments } from '@tinycld/core/server/internal/automation/call-checks'
import { unsharedDrafts } from '@tinycld/core/server/internal/reports/drafts'
import { canActOn, canManage } from '@tinycld/core/shared/internal/lib/member-actions'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const argsSchema = z.object({ userId: z.string() })

const notAllowed = () => reject('not_allowed', 'You cannot remove this person.')

/** The rights of the removal itself. As there, a caller who can remove nobody learns nothing of the person. */
async function checkMayRemove(db: Pick<Tx, 'get'>, callerId: string, userId: string) {
    const caller = await db.get('users', callerId)
    const me = { id: callerId, role: caller?.role, isSuperuser: Boolean(caller?.superuser) }
    if (!canManage(me)) throw notAllowed()
    const target = await db.get('users', userId)
    if (!target || target.deleted) throw reject('not_found', 'This person does not exist.')
    const person = { id: userId, role: target.role, isSuperuser: Boolean(target.superuser) }
    if (!canActOn(me, person)) throw notAllowed()
}

export const removalDrafts = rpc.define(
    'core.removalDrafts',
    async (args: z.infer<typeof argsSchema>, ctx): Promise<{ drafts: number }> => {
        const { userId } = callArguments(argsSchema, args)
        // Full authority: it skips the read rules of `users` and of the reports, and a manager reads no draft of another
        // person. It is safe: the answer is one number, for the own account or for a person whom the caller can remove.
        const { db } = ctx.admin
        if (userId !== ctx.user.id) await checkMayRemove(db, ctx.user.id, userId)
        return { drafts: (await unsharedDrafts(db, userId)).length }
    },
    { scope: 'read' }
)
