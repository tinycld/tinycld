// The user that a rule acts as. A job can wait, so the engine asks at the start of a run and again before each action.

import type { AggregateDb, ReadDb, Rec } from 'ferrobase:server'
import type { Role } from '@tinycld/core/server/internal/automation/parts'
import { usersOfLevelNone } from '@tinycld/core/server/internal/level-none'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'

export interface Actor {
    id: string
    role: Role
}

// The most rights come first: `activeActors` needs this order
const MANAGERS = ['owner', 'admin'] as const satisfies readonly Role[]
const PERSONS = [...MANAGERS, 'member'] as const satisfies readonly Role[]

const NOT_ADMIN = 'The author of this rule is not an admin any more. An admin must save it again.'
const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'
export const NO_APP = 'The author of this rule has no access to the app of this rule now.'
const OTHER_OWNER =
    'This rule has another owner now, so this run stopped. The next runs use the rights of the new owner.'

/** Whether the user writes and runs the rules of the organization. */
export const isManager = ({ role }: { role: string }) => MANAGERS.some(manager => manager === role)

/**
 * Those of the users who are active and have one of the `roles`. It reads no row of a user: a user writes own texts there,
 * and one row that is too large for the memory would stop the job for all users. `role` cannot be a group, because it has
 * a read rule, so each role is a question of its own.
 *
 * The role can change between two questions. So the last question is for all the `roles`: a user who always has one of
 * them is always found, and never with more rights than the user had at one of the questions.
 *
 * `db` needs full authority. With the authority of a user, the server leaves the users out whose role this user cannot
 * read. That is an empty answer and no error, so a member would see all other persons as not active.
 */
async function activeActors(
    db: AggregateDb,
    ids: readonly string[],
    roles: readonly Role[]
): Promise<Actor[]> {
    const found = new Map<string, Actor>()
    for (const [index, role] of roles.entries()) {
        const open = ids.filter(id => !found.has(id))
        if (open.length === 0) break
        const isLast = index === roles.length - 1
        const groups = await db.aggregate('users', {
            where: {
                id: { _in: open },
                role: isLast ? { _in: roles } : { _eq: role },
                disabled: { _eq: false },
                deleted: { _eq: false },
            },
            groupBy: ['id'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        for (const { group } of groups) {
            const id = String(group[0])
            found.set(id, { id, role })
        }
    }
    return [...found.values()]
}

/** Those of the users who can have a rule or a classification now: a guest has none. For `db`, see `activeActors`. */
export const activePersons = (db: AggregateDb, ids: readonly string[]) =>
    activeActors(db, ids, PERSONS)

/**
 * The one check of the owner: each run passes it at its start (`evaluate`), and before each action and in the
 * transaction of each write and each send (`runActor`). So from the commit of the delete of a user on, no rule of this
 * user does anything, also while the rule is still on. No clean-up after the delete is a part of this.
 *
 * With `triggerRef`, a personal rule also needs its owner's level in the package that registered the trigger to be other
 * than `none`. That is the package also for a trigger on a collection of another one.
 *
 * `db` needs full authority: see `activeActors`.
 */
export async function ruleActor(
    db: AggregateDb,
    { scope, owner }: Pick<Rec<'core/rules'>, 'scope' | 'owner'>,
    triggerRef?: string
): Promise<Actor | { refused: string }> {
    const isOrg = scope === 'org'
    const [actor] = await activeActors(db, [owner], isOrg ? MANAGERS : PERSONS)
    if (actor === undefined) return { refused: isOrg ? NOT_ADMIN : NOT_ACTIVE }
    if (isOrg || triggerRef === undefined || isManager(actor)) return actor
    const { pkg } = parseRefSafe(triggerRef)
    const shutOut = await usersOfLevelNone(db, [owner], [pkg])
    return shutOut.has(owner) ? { refused: NO_APP } : actor
}

/**
 * As `ruleActor`, for a run that is at work. `owner` is the one at the event, and the rule can have another one now.
 * Ferrobase does not look at the row of a user in `as`, and the owner can be deleted or lose the role during an action.
 * So ask in the transaction that acts: the server has one writer, and no change of the owner comes before its commit.
 */
export async function runActor(
    db: ReadDb & AggregateDb,
    { id, scope }: Pick<Rec<'core/rules'>, 'id' | 'scope'>,
    owner: string,
    triggerRef: string
): Promise<Actor | { refused: string }> {
    const actor = await ruleActor(db, { scope, owner }, triggerRef)
    if (!('refused' in actor)) return actor
    const now = await db.get('core/rules', id)
    return now !== null && now.owner !== owner ? { refused: OTHER_OWNER } : actor
}
