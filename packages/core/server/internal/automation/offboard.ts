// What happens to the rules of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of it.

import { type OffboardContext, reject } from 'ferrobase:server'
import { OFFBOARD_LIMITS } from '@tinycld/core/server/internal/automation/limits'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'
import { idPartsOf } from '@tinycld/core/server/internal/ids'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'

interface Context extends Pick<OffboardContext, 'user' | 'to' | 'self' | 'db'> {
    deadline: OffboardDeadline
}

function refusal(cause: keyof typeof OFFBOARD_LIMITS.texts, self: boolean) {
    const { own, other } = OFFBOARD_LIMITS.texts[cause]
    return reject('too_many_rules', self ? own : other)
}

async function countRules({ user, db }: Pick<Context, 'user' | 'db'>) {
    const groups = await db.aggregate('core/rules', {
        where: { owner: { _eq: user.id } },
        groupBy: ['scope', 'enabled'],
        measures: [
            { fn: 'count', as: 'count' },
            { fn: 'sum', field: 'size', as: 'size' },
        ],
    })
    const totalOf = (scope: string, isOn: boolean) => {
        const found = groups.find(({ group }) => group[0] === scope && group[1] === isOn)
        // No size for a rule from raw SQL. `writes.maxChangeBytes` of the server is then the only limit
        return { count: Number(found?.values.count ?? 0), size: Number(found?.values.size ?? 0) }
    }
    const orgOn = totalOf('org', true)
    const orgOff = totalOf('org', false)
    return {
        personalOn: totalOf('personal', true).count,
        orgOn,
        org: { count: orgOn.count + orgOff.count, size: orgOn.size + orgOff.size },
    }
}

/**
 * Call it in the `hooks.offboard` of core. It checks and reads, with no write, and gives the function that does the writes
 * and gives the counts. Both are a part of the transaction of the delete.
 *
 * - The rules of the organization go to `to`, and stay on or off. With no `to`, they go off and keep their secrets, and
 *   an admin who turns one on becomes its owner. The same happens when `to` is no owner or admin: the engine refuses each
 *   run of such a rule, so it would stay on and only fill the history with errors. `orgRulesNotMoved` counts these.
 *   Above `OFFBOARD_LIMITS`, it refuses the delete with a text that says what to do, before the first write. When the time
 *   of all parts of core ends, `deadline` refuses the delete.
 * - The personal rules stay with the leaver, and stop at the commit. The hook of core then calls `startCleanUp`, which
 *   turns them off and deletes their secrets, for the most part in a job. So their number and their size never refuse the
 *   delete.
 *
 * The runs stay. One that is at work has the leaver as its owner, so its next action does not start.
 *
 * No `beforeCommit` hook sees the writes here: a trigger on `core/rules` does not start, and the audit log gets no entry.
 */
export async function offboardRules(context: Context) {
    const { user, to, self, db, deadline } = context
    const heir = to && (await ruleActor(db, { scope: 'org', owner: to.id }))
    const newOwner = heir && 'id' in heir ? heir.id : null
    deadline.check()

    const { personalOn, orgOn, org } = await countRules(context)
    const toWrite = newOwner === null ? orgOn : org
    if (toWrite.count > OFFBOARD_LIMITS.org) throw refusal('org', self)
    if (toWrite.size > OFFBOARD_LIMITS.size) throw refusal('tooLarge', self)
    deadline.check()

    const orgIds: string[] = []
    for (const enabled of newOwner === null ? [true] : [true, false]) {
        const where = {
            owner: { _eq: user.id },
            scope: { _eq: 'org' },
            enabled: { _eq: enabled },
        } as const
        for await (const ids of idPartsOf(db, 'core/rules', where)) {
            orgIds.push(...ids)
            deadline.check()
        }
    }
    return async () => {
        const set = newOwner === null ? ({ enabled: false } as const) : { owner: newOwner }
        // Not in a batch: the time is checked after each write, because a hook of a package can make each one slow
        for (const id of orgIds) {
            await db.update('core/rules', id, set, { record: false })
            deadline.check()
        }
        return {
            personalRulesStopped: personalOn,
            orgRulesMoved: newOwner === null ? 0 : org.count,
            orgRulesOff: newOwner === null ? orgOn.count : 0,
            orgRulesNotMoved: to !== null && newOwner === null ? org.count : 0,
        }
    }
}
