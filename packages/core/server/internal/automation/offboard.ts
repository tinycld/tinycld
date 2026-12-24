// What happens to the rules of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of it.

import type { OffboardContext, Rec, Tx } from 'ferrobase:server'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'

/** The rows of one read. `db.find` gives full rows, and one rule can have 1 MiB, so a page of these fits the memory. */
const PAGE = 20

type Rule = Rec<'core/rules'>

/**
 * Gives all rules of the owner in the scope to `write`, a page at a time. Each page starts after the last id of the page
 * before: a write can take a rule from the owner, and then a page by an offset would pass over rules.
 */
async function forEachPage(
    db: Tx,
    owner: string,
    scope: 'personal' | 'org',
    write: (rules: Rule[]) => Promise<void>
) {
    let after = ''
    for (;;) {
        const page = await db.find('core/rules', {
            where: { owner: { _eq: owner }, scope: { _eq: scope }, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: PAGE,
        })
        if (page.length > 0) await write(page)
        const last = page[PAGE - 1]
        if (last === undefined) return
        after = last.id
    }
}

async function turnOff(rules: Rule[], db: Tx): Promise<number> {
    const on = rules.filter(({ enabled }) => enabled)
    await db.batch(on.map(({ id }) => ({ update: 'core/rules', id, set: { enabled: false } })))
    return on.length
}

/** `_in` takes at most 100 values, so `rules` is one page. */
async function deleteSecretsOf(rules: Rule[], db: Tx): Promise<number> {
    let count = 0
    for (;;) {
        // The secrets of the page before are gone, so each read is the first page
        const secrets = await db.find('core/rule_secrets', {
            where: { rule: { _in: rules.map(({ id }) => id) } },
            // The order of the index. By the default order, by id, each read would sort all secrets of these rules
            orderBy: [
                { field: 'rule', direction: 'asc' },
                { field: 'action_uid', direction: 'asc' },
            ],
            limit: PAGE,
        })
        await db.batch(secrets.map(({ id }) => ({ delete: 'core/rule_secrets', id })))
        count += secrets.length
        if (secrets.length < PAGE) return count
    }
}

/**
 * Call it in the `hooks.offboard` of core, which gives its counts back. It is a part of the transaction of the delete.
 *
 * - The personal rules go off and lose their secrets. They stay with the leaver.
 * - The rules of the organization go to `to`, and stay on or off. With no `to`, they go off and keep their secrets, and
 *   an admin who turns one on becomes its owner. The same happens when `to` is no owner or admin: the engine refuses each
 *   run of such a rule, so it would stay on and only fill the history with errors. `orgRulesNotMoved` counts these.
 *
 * The hooks of all packages together have 5 s. Then the delete fails with `offboard_failed`. In a test, 20,000 rules of
 * the organization went to a new owner, and 40,000 did not. Of rules with 1 MiB, 200 went and 400 did not. An admin can
 * then delete rules of the organization first. 40,000 personal rules that were off took less than 3 s.
 *
 * The runs stay. One that is at work has the leaver as its owner, so its next action does not start.
 *
 * No `beforeCommit` hook sees these writes:
 * - The number of rules of a person is not counted. It is only for personal rules, and `to` gets none of these.
 * - A trigger on `core/rules` does not start, and the audit log gets no entry.
 */
export async function offboardRules({ user, to, db }: Pick<OffboardContext, 'user' | 'to' | 'db'>) {
    const heir = to && (await ruleActor(db, { scope: 'org', owner: to.id }))
    const newOwner = heir && 'id' in heir ? heir.id : null
    const counts = {
        personalRulesOff: 0,
        ruleSecretsDeleted: 0,
        orgRulesMoved: 0,
        orgRulesOff: 0,
        orgRulesNotMoved: 0,
    }
    await forEachPage(db, user.id, 'personal', async rules => {
        counts.personalRulesOff += await turnOff(rules, db)
        counts.ruleSecretsDeleted += await deleteSecretsOf(rules, db)
    })
    await forEachPage(db, user.id, 'org', async rules => {
        if (newOwner === null) {
            counts.orgRulesOff += await turnOff(rules, db)
            if (to !== null) counts.orgRulesNotMoved += rules.length
            return
        }
        const set = { owner: newOwner }
        await db.batch(rules.map(({ id }) => ({ update: 'core/rules', id, set })))
        counts.orgRulesMoved += rules.length
    })
    return counts
}
