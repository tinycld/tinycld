// The secrets of the actions of rules. A rule holds only `SAVED_SECRET`, and no client reads `core/rule_secrets`.

import { type BatchOperation, type Rec, reject, type Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { secretParamOf } from '@tinycld/core/server/internal/automation/entries'
import {
    type RuleActionItem,
    SAVED_SECRET,
    SECRET_MAX,
} from '@tinycld/core/shared/internal/lib/automation/api'

const PAGE = 200

/** All secrets of the rule, without their values. */
async function secretsOf(tx: Tx, ruleId: string) {
    const all: Pick<Rec<'core/rule_secrets'>, 'id' | 'action_uid'>[] = []
    for (let after = ''; ; ) {
        const page = await tx.find('core/rule_secrets', {
            where: { rule: { _eq: ruleId }, action_uid: { _gt: after } },
            orderBy: [{ field: 'action_uid', direction: 'asc' }],
            fields: ['action_uid'],
            limit: PAGE,
        })
        all.push(...page)
        const last = page.at(-1)
        if (last === undefined || page.length < PAGE) return all
        after = last.action_uid
    }
}

const deleteOf = ({ id }: { id: string }) => ({ delete: 'core/rule_secrets' as const, id })

/** Deletes all secrets of the rule. */
export async function deleteSecrets(tx: Tx, ruleId: string) {
    const rows = await secretsOf(tx, ruleId)
    if (rows.length > 0) await tx.batch(rows.map(deleteOf))
}

/**
 * Takes each new secret out of `actions`, which it changes, and stores it. `before` has the stored actions by `uid`.
 * An action gets only the stored secret of the same `uid` and `ref`.
 *
 * One read and one batch for all actions: a call of the database for each secret costs about 0.2 ms of the 100 ms that the
 * hook has.
 */
export async function takeSecrets(
    tx: Tx,
    ruleId: string,
    actions: readonly RuleActionItem[],
    before: ReadonlyMap<string, RuleActionItem>
) {
    const rows = await secretsOf(tx, ruleId)
    const rowOf = new Map(rows.map(row => [row.action_uid, row]))
    const writes: BatchOperation[] = []
    const added: { action_uid: string; value: string }[] = []
    const keep = new Set<string>()
    for (const [index, action] of actions.entries()) {
        const { uid, ref, params } = action
        const stored = before.get(uid)
        // Also an action of a package that is not installed, whose secret param no definition names
        if (isSame(action, stored)) {
            keep.add(uid)
            continue
        }
        const key = secretParamOf(ref)
        const value = key === undefined ? undefined : ownValue(params, key)
        if (key === undefined || value === undefined || value === '') continue
        const row = rowOf.get(uid)
        const field = `actions.${index}.params.${key}`
        if (value !== SAVED_SECRET) {
            const set = { value: String(value) }
            if (set.value.length > SECRET_MAX) {
                const message = `A secret has at most ${SECRET_MAX} characters.`
                throw reject('secret_too_long', message, { field })
            }
            if (row === undefined) added.push({ action_uid: uid, ...set })
            else writes.push({ update: 'core/rule_secrets', id: row.id, set })
        } else if (stored?.ref !== ref || row === undefined) {
            throw reject('secret_missing', 'Enter the secret again.', { field })
        }
        // A new object: the params of a parsed action can be those of the caller
        action.params = { ...params, [key]: SAVED_SECRET }
        keep.add(uid)
    }
    // A new secret takes the row of one that goes, with another uid and value: one write in place of two
    const free = rows.filter(row => !keep.has(row.action_uid))
    for (const set of added) {
        const row = free.pop()
        writes.push(
            row === undefined
                ? { create: 'core/rule_secrets', record: { rule: ruleId, ...set } }
                : { update: 'core/rule_secrets', id: row.id, set }
        )
    }
    writes.push(...free.map(deleteOf))
    if (writes.length > 0) await tx.batch(writes)
}
