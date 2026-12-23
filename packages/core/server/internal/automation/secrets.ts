// The secrets of the actions of rules. A rule holds only `SAVED_SECRET`, and no client reads `core/rule_secrets`.

import { reject, type Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { secretParamOf } from '@tinycld/core/server/internal/automation/rule-checks'
import { type RuleActionItem, SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'

const ofRule = (ruleId: string) => ({ rule: { _eq: ruleId } })

async function rowOf(tx: Tx, ruleId: string, actionUid: string) {
    const [row] = await tx.find('core/rule_secrets', {
        where: { _and: [ofRule(ruleId), { action_uid: { _eq: actionUid } }] },
        limit: 1,
    })
    return row
}

/** The secret of an action of a rule, or null. `tx` needs full authority. */
export async function ruleSecret(tx: Tx, ruleId: string, actionUid: string) {
    return (await rowOf(tx, ruleId, actionUid))?.value ?? null
}

async function storeSecret(tx: Tx, ruleId: string, actionUid: string, value: string) {
    const row = await rowOf(tx, ruleId, actionUid)
    if (row) await tx.update('core/rule_secrets', row.id, { value })
    else await tx.create('core/rule_secrets', { rule: ruleId, action_uid: actionUid, value })
}

/** Deletes the secrets of the rule, but those of the actions in `keep`. */
export async function deleteSecrets(tx: Tx, ruleId: string, keep: ReadonlySet<string> = new Set()) {
    const rows = await tx.find('core/rule_secrets', { where: ofRule(ruleId) })
    for (const row of rows) {
        if (!keep.has(row.action_uid)) await tx.delete('core/rule_secrets', row.id)
    }
}

/**
 * Takes each new secret out of `actions`, which it changes, and stores it. `before` has the stored actions by `uid`.
 * An action gets only the stored secret of the same `uid` and `ref`.
 */
export async function takeSecrets(
    tx: Tx,
    ruleId: string,
    actions: readonly RuleActionItem[],
    before: ReadonlyMap<string, RuleActionItem>
) {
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
        if (value !== SAVED_SECRET) await storeSecret(tx, ruleId, uid, String(value))
        else if (stored?.ref !== ref || (await ruleSecret(tx, ruleId, uid)) === null) {
            throw reject('secret_missing', 'Enter the secret again.', {
                field: `actions.${index}.params.${key}`,
            })
        }
        params[key] = SAVED_SECRET
        keep.add(uid)
    }
    await deleteSecrets(tx, ruleId, keep)
}
