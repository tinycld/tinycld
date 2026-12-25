// What happens to the rules of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of it.

import { type OffboardContext, reject, type Tx } from 'ferrobase:server'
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
 * Writes one rule at a time: a batch holds all its full rows in the memory of the hook (G118). `added` gets the size of
 * each one, because the commit holds all changed rules in the memory of the server.
 */
async function updateEach(
    db: Tx,
    ids: string[],
    set: { enabled: false } | { owner: string },
    added: (size: number) => void
) {
    for (const id of ids) added(JSON.stringify(await db.update('core/rules', id, set)).length)
}

/**
 * Call it in the `hooks.offboard` of core. It checks and reads, with no write, and gives the function that does the writes
 * and gives the counts. Both are a part of the transaction of the delete.
 *
 * - The rules of the organization go to `to`, and stay on or off. With no `to`, they go off and keep their secrets, and
 *   an admin who turns one on becomes its owner. The same happens when `to` is no owner or admin: the engine refuses each
 *   run of such a rule, so it would stay on and only fill the history with errors. `orgRulesNotMoved` counts these.
 *   Above `OFFBOARD_LIMITS`, it refuses the delete with a text that says what to do. The numbers come before the first
 *   write. The characters of the rules show only at the writes. The sum of the field `size` is no replacement: it is
 *   an estimate of the memory, not the characters that this limit counts, and an empty one means too large. When the time of all parts of core ends, `deadline` refuses the delete.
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
        let size = 0
        const set = newOwner === null ? ({ enabled: false } as const) : { owner: newOwner }
        await updateEach(db, orgIds, set, ofRule => {
            size += ofRule
            if (size > OFFBOARD_LIMITS.size) throw refusal('tooLarge', self)
            deadline.check()
        })
        return {
            personalRulesStopped: personalOn,
            orgRulesMoved: newOwner === null ? 0 : org,
            orgRulesOff: newOwner === null ? orgOn : 0,
            orgRulesNotMoved: to !== null && newOwner === null ? org : 0,
        }
    }
}
