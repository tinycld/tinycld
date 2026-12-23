// How a stored secret is read. It is not in `secrets.ts`, because that file needs `ferrobase:server`, and a unit test of
// a step cannot load it.

import type { ReadDb } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { secretParamOf } from '@tinycld/core/server/internal/automation/entries'
import { type RuleActionItem, SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'

type Finder = Pick<ReadDb, 'find'>

export async function secretRow(db: Finder, ruleId: string, actionUid: string) {
    const [row] = await db.find('core/rule_secrets', {
        where: { _and: [{ rule: { _eq: ruleId } }, { action_uid: { _eq: actionUid } }] },
        limit: 1,
    })
    return row
}

/** The secret of an action of a rule, or null. `db` needs full authority. */
export async function ruleSecret(db: Finder, ruleId: string, actionUid: string) {
    return (await secretRow(db, ruleId, actionUid))?.value ?? null
}

/** A param that became a secret in an update of its package can still have its text in the rule. */
export function withoutSecret(action: RuleActionItem): RuleActionItem {
    const key = secretParamOf(action.ref)
    if (key === undefined || (ownValue(action.params, key) ?? '') === '') return action
    return { ...action, params: { ...action.params, [key]: SAVED_SECRET } }
}

const CHANGED = 'This rule changed during the run.'
const MISSING = 'The signing secret of this action is missing. Enter it again.'

/**
 * The secret for a planned action, or null when the action has none. The secret is the one of now, and the action is
 * that of the event. So the rule must still have the same action: else a new secret could go to an old address.
 */
export async function secretOfAction(
    db: Pick<ReadDb, 'find' | 'get'>,
    ruleId: string,
    action: RuleActionItem
): Promise<string | null> {
    const key = secretParamOf(action.ref)
    if (key === undefined || ownValue(action.params, key) !== SAVED_SECRET) return null
    // Before the rule: a change between the two reads then shows in the rule
    const secret = await ruleSecret(db, ruleId, action.uid)
    const rule = await db.get('core/rules', ruleId)
    const now = ((rule?.actions ?? []) as RuleActionItem[]).find(({ uid }) => uid === action.uid)
    if (now === undefined || !isSame(withoutSecret(now), action)) throw new Error(CHANGED)
    if (secret === null) throw new Error(MISSING)
    return secret
}

function base64Forms(value: string): string[] {
    const bytes = Array.from(new TextEncoder().encode(value), byte => String.fromCharCode(byte))
    const base64 = btoa(bytes.join(''))
    const unpadded = base64.replace(/=+$/, '')
    return [base64, unpadded, unpadded.replaceAll('+', '-').replaceAll('/', '_')]
}

/** The secret as JSON, a URL, a form and a header write it. */
function formsOf(secret: string): string[] {
    // A receiver can trim the secret before it writes it in one of these forms
    return [secret, secret.trim()].flatMap(value => [
        value,
        JSON.stringify(value).slice(1, -1),
        encodeURIComponent(value.toWellFormed()),
        new URLSearchParams({ t: value }).toString().slice('t='.length),
        ...base64Forms(value),
    ])
}

/** Takes the secret out of a text, also in its usual encoded forms. */
export function withoutText(text: string, secret: string | null): string {
    if (secret === null || secret.trim() === '') return text
    // The longest first: a form can be the start of another one, and the rest of that one would stay
    const forms = [...new Set(formsOf(secret))].sort((a, b) => b.length - a.length)
    const patterns = forms.map(form => form.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
    // In one pass, so that a short secret is not found in the text that takes its place
    return text.replace(new RegExp(patterns.join('|'), 'g'), '[secret]')
}
