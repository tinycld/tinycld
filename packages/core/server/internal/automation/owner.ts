// The user that a rule acts as. A job can wait, so the engine asks at the start of a run and again before each action.

import type { ReadDb, Rec } from 'ferrobase:server'
import type { Role } from '@tinycld/core/server/internal/automation/parts'

export interface Actor {
    id: string
    role: Role
}

const MANAGERS: ReadonlySet<string> = new Set<Role>(['owner', 'admin'])
const PERSONS: ReadonlySet<string> = new Set<Role>(['owner', 'admin', 'member'])

const NOT_ADMIN = 'The author of this rule is not an admin any more. An admin must save it again.'
const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'
const OTHER_OWNER =
    'This rule has another owner now, so this run stopped. The next runs use the rights of the new owner.'

/** Whether the user writes and runs the rules of the organization. */
export const isManager = ({ role }: { role: string }) => MANAGERS.has(role)

/**
 * The one check of the owner: each run passes it at its start (`evaluate`), and before each action and in the
 * transaction of each write and each send (`runActor`). So from the commit of the delete of a user on, no rule of this
 * user does anything, also while the rule is still on. No clean-up after the delete is a part of this.
 *
 * `db` needs full authority.
 */
export async function ruleActor(
    db: ReadDb,
    { scope, owner }: Pick<Rec<'core/rules'>, 'scope' | 'owner'>
): Promise<Actor | { refused: string }> {
    const isOrg = scope === 'org'
    const user = await db.get('users', owner)
    const roles = isOrg ? MANAGERS : PERSONS
    if (user === null || user.disabled || user.deleted || !roles.has(user.role ?? '')) {
        return { refused: isOrg ? NOT_ADMIN : NOT_ACTIVE }
    }
    return { id: user.id, role: user.role as Role }
}

/**
 * As `ruleActor`, for a run that is at work. `owner` is the one at the event, and the rule can have another one now.
 * Ferrobase does not look at the row of a user in `as`, and the owner can be deleted or lose the role during an action.
 * So ask in the transaction that acts: the server has one writer, and no change of the owner comes before its commit.
 */
export async function runActor(
    db: ReadDb,
    { id, scope }: Pick<Rec<'core/rules'>, 'id' | 'scope'>,
    owner: string
): Promise<Actor | { refused: string }> {
    const actor = await ruleActor(db, { scope, owner })
    if (!('refused' in actor)) return actor
    const now = await db.get('core/rules', id)
    return now !== null && now.owner !== owner ? { refused: OTHER_OWNER } : actor
}
