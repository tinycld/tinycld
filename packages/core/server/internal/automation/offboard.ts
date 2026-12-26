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
        measures: [{ fn: 'count', as: 'count' }],
    })
    const numberOf = (scope: string, isOn: boolean) => {
        const found = groups.find(({ group }) => group[0] === scope && group[1] === isOn)
        return Number(found?.values.count ?? 0)
    }
    const orgOn = numberOf('org', true)
    return {
        personalOn: numberOf('personal', true),
        orgOn,
        org: orgOn + numberOf('org', false),
    }
}

/**
 * The sum of `size` of the rules of the organization. The index does not have this field, so the server reads each of
 * these rules: call it after the check of their number, and not for the personal ones, which have no limit. A rule from
 * raw SQL can have no size and counts as 0. Then only the limit of the server is left.
 */
async function sizeOfOrgRules(user: string, enabled: readonly boolean[], db: Context['db']) {
    const [found] = await db.aggregate('core/rules', {
        where: { owner: { _eq: user }, scope: { _eq: 'org' }, enabled: { _in: enabled } },
        measures: [{ fn: 'sum', field: 'size', as: 'size' }],
    })
    return Number(found?.values.size ?? 0)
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
    if ((newOwner === null ? orgOn : org) > OFFBOARD_LIMITS.org) throw refusal('org', self)
    deadline.check()

    /** Which rules need a write. */
    const states = newOwner === null ? [true] : [true, false]
    const size = await sizeOfOrgRules(user.id, states, db)
    if (size > OFFBOARD_LIMITS.size) throw refusal('tooLarge', self)
    deadline.check()

    const orgIds: string[] = []
    for (const enabled of states) {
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
            orgRulesMoved: newOwner === null ? 0 : org,
            orgRulesOff: newOwner === null ? orgOn : 0,
            orgRulesNotMoved: to !== null && newOwner === null ? org : 0,
        }
    }
}
