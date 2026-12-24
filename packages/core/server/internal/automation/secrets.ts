// The secrets of the actions of rules. A rule holds only `SAVED_SECRET`, and no client reads `core/rule_secrets`.

import { reject, type Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { secretParamOf } from '@tinycld/core/server/internal/automation/entries'
import { ruleSecret, secretRow } from '@tinycld/core/server/internal/automation/stored-secret'
import {
    type RuleActionItem,
    SAVED_SECRET,
    SECRET_MAX,
} from '@tinycld/core/shared/internal/lib/automation/api'

async function storeSecret(tx: Tx, ruleId: string, actionUid: string, value: string) {
    const row = await secretRow(tx, ruleId, actionUid)
    if (row) await tx.update('core/rule_secrets', row.id, { value })
    else await tx.create('core/rule_secrets', { rule: ruleId, action_uid: actionUid, value })
}

/** Deletes the secrets of the rule, but those of the actions in `keep`. */
export async function deleteSecrets(tx: Tx, ruleId: string, keep: ReadonlySet<string> = new Set()) {
    const rows = await tx.find('core/rule_secrets', { where: { rule: { _eq: ruleId } } })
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
        const field = `actions.${index}.params.${key}`
        if (value !== SAVED_SECRET) {
            const secret = String(value)
            if (secret.length > SECRET_MAX) {
                const message = `A secret has at most ${SECRET_MAX} characters.`
                throw reject('secret_too_long', message, { field })
            }
            await storeSecret(tx, ruleId, uid, secret)
        } else if (stored?.ref !== ref || (await ruleSecret(tx, ruleId, uid)) === null) {
            throw reject('secret_missing', 'Enter the secret again.', { field })
        }
        params[key] = SAVED_SECRET
        keep.add(uid)
    }
    await deleteSecrets(tx, ruleId, keep)
}
