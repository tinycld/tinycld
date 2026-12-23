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

/** Whether the user writes and runs the rules of the organization. */
export const isManager = ({ role }: { role: string }) => MANAGERS.has(role)

/** `db` needs full authority. */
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
