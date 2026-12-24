// What happens to the rules of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of it.

import type { BatchOperation, OffboardContext, Tx } from 'ferrobase:server'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'

/** The most values that `_in` takes. */
const MOST_VALUES = 100

async function deleteSecretsOf(ruleIds: readonly string[], db: Tx): Promise<number> {
    let count = 0
    for (let start = 0; start < ruleIds.length; start += MOST_VALUES) {
        const secrets = await db.find('core/rule_secrets', {
            where: { rule: { _in: ruleIds.slice(start, start + MOST_VALUES) } },
        })
        await db.batch(secrets.map(({ id }) => ({ delete: 'core/rule_secrets', id })))
        count += secrets.length
    }
    return count
}

/**
 * Call it in the `hooks.offboard` of core, which gives its counts back. It is a part of the transaction of the delete.
 *
 * - The personal rules go off and lose their secrets. They stay with the leaver.
 * - The rules of the organization go to `to`, and stay on or off. With no `to`, they go off and keep their secrets, and
 *   an admin who turns one on becomes its owner. The same happens when `to` is no owner or admin: the engine refuses each
 *   run of such a rule, so it would stay on and only fill the history with errors. `orgRulesNotMoved` counts these.
 *
 * The runs stay. One that is at work has the leaver as its owner, so its next action does not start.
 *
 * No `beforeCommit` hook sees these writes:
 * - The number of rules of a person is not counted. It is only for personal rules, and `to` gets none of these.
 * - A trigger on `core/rules` does not start, and the audit log gets no entry.
 */
export async function offboardRules({ user, to, db }: Pick<OffboardContext, 'user' | 'to' | 'db'>) {
    const rules = await db.find('core/rules', { where: { owner: { _eq: user.id } } })
    const personal = rules.filter(({ scope }) => scope === 'personal')
    const ofOrg = rules.filter(({ scope }) => scope === 'org')
    const heir = to && (await ruleActor(db, { scope: 'org', owner: to.id }))
    const newOwner = heir && 'id' in heir ? heir.id : null

    const personalOn = personal.filter(({ enabled }) => enabled)
    const orgOn = newOwner === null ? ofOrg.filter(({ enabled }) => enabled) : []
    const moved = newOwner === null ? [] : ofOrg
    const writes: BatchOperation[] = [...personalOn, ...orgOn].map(({ id }) => ({
        update: 'core/rules',
        id,
        set: { enabled: false },
    }))
    if (newOwner !== null) {
        for (const { id } of moved) {
            writes.push({ update: 'core/rules', id, set: { owner: newOwner } })
        }
    }
    await db.batch(writes)
    return {
        personalRulesOff: personalOn.length,
        ruleSecretsDeleted: await deleteSecretsOf(
            personal.map(({ id }) => id),
            db
        ),
        orgRulesMoved: moved.length,
        orgRulesOff: orgOn.length,
        orgRulesNotMoved: to !== null && newOwner === null ? ofOrg.length : 0,
    }
}
