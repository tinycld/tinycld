// What happens to the rules of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of it.

import { type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { OFFBOARD_LIMITS } from '@tinycld/core/server/internal/automation/limits'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'
import { idsOf } from '@tinycld/core/server/internal/offboard/ids'

/** The most values that `_in` takes. */
const MOST_VALUES = 100

type Context = Pick<OffboardContext, 'user' | 'to' | 'self' | 'db'>

function refusal(cause: keyof typeof OFFBOARD_LIMITS.texts, self: boolean) {
    const { own, other } = OFFBOARD_LIMITS.texts[cause]
    return reject('too_many_rules', self ? own : other)
}

async function countRules({ user, db }: Context) {
    const groups = await db.aggregate('core/rules', {
        where: { owner: { _eq: user.id } },
        groupBy: ['scope', 'enabled'],
        measures: [{ fn: 'count', as: 'count' }],
    })
    const numberOf = (scope: string, isOn: boolean) => {
        const found = groups.find(({ group }) => group[0] === scope && group[1] === isOn)
        return Number(found?.values.count ?? 0)
    }
    const personalOn = numberOf('personal', true)
    const orgOn = numberOf('org', true)
    return {
        personalOn,
        personal: personalOn + numberOf('personal', false),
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

async function deleteSecretsOf(db: Tx, ruleIds: string[], checkTime: () => void) {
    let count = 0
    for (let start = 0; start < ruleIds.length; start += MOST_VALUES) {
        const secrets = await idsOf(db, 'core/rule_secrets', {
            rule: { _in: ruleIds.slice(start, start + MOST_VALUES) },
        })
        for (let first = 0; first < secrets.length; first += MOST_VALUES) {
            checkTime()
            const part = secrets.slice(first, first + MOST_VALUES)
            await db.batch(part.map(id => ({ delete: 'core/rule_secrets', id })))
        }
        count += secrets.length
    }
    return count
}

/**
 * Call it first in the `hooks.offboard` of core, which gives its counts back: it can refuse the delete, and then no other
 * work is done for nothing. It is a part of the transaction of the delete.
 *
 * - The personal rules go off and lose their secrets. They stay with the leaver.
 * - The rules of the organization go to `to`, and stay on or off. With no `to`, they go off and keep their secrets, and
 *   an admin who turns one on becomes its owner. The same happens when `to` is no owner or admin: the engine refuses each
 *   run of such a rule, so it would stay on and only fill the history with errors. `orgRulesNotMoved` counts these.
 * - Above `OFFBOARD_LIMITS`, it refuses the delete with a text that says what to do. The numbers come before the first
 *   write. The size of the rules shows only in the time of the writes.
 *
 * The runs stay. One that is at work has the leaver as its owner, so its next action does not start.
 *
 * No `beforeCommit` hook sees these writes:
 * - The number of rules of a person is not counted. It is only for personal rules, and `to` gets none of these.
 * - A trigger on `core/rules` does not start, and the audit log gets no entry.
 */
export async function offboardRules(context: Context) {
    const { user, to, self, db } = context
    const start = Date.now()
    let size = 0
    const checkTime = () => {
        if (Date.now() - start > OFFBOARD_LIMITS.time) throw refusal('tooLarge', self)
    }
    const added = (ofRule: number) => {
        size += ofRule
        if (size > OFFBOARD_LIMITS.size) throw refusal('tooLarge', self)
        checkTime()
    }
    const heir = to && (await ruleActor(db, { scope: 'org', owner: to.id }))
    const newOwner = heir && 'id' in heir ? heir.id : null

    const { personalOn, personal, orgOn, org } = await countRules(context)
    if ((newOwner === null ? orgOn : org) > OFFBOARD_LIMITS.org) throw refusal('org', self)
    if (personal > OFFBOARD_LIMITS.personal) throw refusal('personal', self)

    const rulesOf = (scope: 'personal' | 'org', enabled: boolean) =>
        idsOf(db, 'core/rules', {
            owner: { _eq: user.id },
            scope: { _eq: scope },
            enabled: { _eq: enabled },
        })
    const toTurnOff = await rulesOf('personal', true)
    const personalIds = [...toTurnOff, ...(await rulesOf('personal', false))]
    const orgIds = await rulesOf('org', true)
    if (newOwner !== null) orgIds.push(...(await rulesOf('org', false)))

    await updateEach(db, toTurnOff, { enabled: false }, added)
    const ruleSecretsDeleted = await deleteSecretsOf(db, personalIds, checkTime)
    const set = newOwner === null ? ({ enabled: false } as const) : { owner: newOwner }
    await updateEach(db, orgIds, set, added)
    return {
        personalRulesOff: personalOn,
        ruleSecretsDeleted,
        orgRulesMoved: newOwner === null ? 0 : org,
        orgRulesOff: newOwner === null ? orgOn : 0,
        orgRulesNotMoved: to !== null && newOwner === null ? org : 0,
    }
}
