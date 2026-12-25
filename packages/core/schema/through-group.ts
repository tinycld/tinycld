// A right that a user gets through a user group. Use this in each access rule that reads `group_members`: a guest gets
// nothing from a group, also while a membership row of that person is still there. Core deletes such a row after the
// role change, not in it.
import {
    and,
    type CollectionDefinition,
    eq,
    exists,
    type FieldMap,
    ferrobaseTables,
    inList,
    type RuleExpr,
    type relation,
    user,
} from '@ferrobase/client/schema'

const { group_members } = ferrobaseTables

/** The fields of a table of grants: one row gives a group, in `group_id`, a right. */
type GrantFields = FieldMap & Record<'group_id', ReturnType<typeof relation>>

type GrantsCondition<F extends FieldMap> = Parameters<typeof exists<F, FieldMap>>[1]

type GroupId = Parameters<typeof eq>[1]

/** The user is in the group of this row, and is no guest. */
export function throughGroup(groupId: GroupId): RuleExpr
/**
 * A row of `grants` matches `where`, the user is in the group of that row, and is no guest. It counts 2 against the 8
 * `exists` of a rule.
 */
export function throughGroup<F extends GrantFields>(
    grants: CollectionDefinition<F>,
    where: GrantsCondition<F>
): RuleExpr
export function throughGroup<F extends GrantFields>(
    from: GroupId | CollectionDefinition<F>,
    where?: GrantsCondition<F>
): RuleExpr {
    const found = where
        ? exists(from as CollectionDefinition<F>, where, {
              through: [
                  group_members,
                  (member, grant) =>
                      // TypeScript does not know the kind of a field of `F`. `group_id` is a relation, as here
                      and(
                          eq(member.group_id, grant.group_id as typeof member.group_id),
                          eq(member.user, user.id)
                      ),
              ],
          })
        : exists(group_members, member =>
              and(eq(member.group_id, from as GroupId), eq(member.user, user.id))
          )
    return and(inList(user.role, ['owner', 'admin', 'member']), found)
}
