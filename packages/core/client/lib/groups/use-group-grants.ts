import { newId } from '@ferrobase/client'
import {
    type Collection,
    isNull,
    type Ref,
    type StandardSchema,
    type UtilsRecord,
} from '@tanstack/db'
import { type LiveQueryKey, useLiveQuery } from '@tanstack/react-db'
import { isGone, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import type {
    GroupGrant,
    GroupGrantRow,
    GroupRoleOption,
    NewGroupGrant,
} from '@tinycld/core/client/lib/groups/types'
import { useMutation } from '@tinycld/core/client/lib/mutations'

const DENIED = 'You cannot change who has access.'

const TEXTS = {
    add: {
        rule_denied: DENIED,
        conflict: 'This group has access already.',
        invalid_row: 'This group does not exist now.',
    },
    changeRole: { rule_denied: DENIED, not_found: 'This group does not have access now.' },
    remove: { rule_denied: DENIED },
}

export interface UseGroupGrantsOptions<
    Role extends string,
    Row extends GroupGrantRow<Role>,
    Schema extends StandardSchema<unknown>,
    Insert extends object,
> {
    /** The access table of the package. */
    collection: Collection<Row, string, UtilsRecord, Schema, Insert>
    roles: readonly GroupRoleOption<Role>[]
    /**
     * Each value that `isForResource` uses, such as the id of the record. With a value that is absent here, the hook
     * keeps the grants of the record before.
     */
    queryKey: LiveQueryKey
    /** The condition that picks the grants of one record. It goes to the server, so write it with `eq` and `and`. */
    isForResource: (grant: Ref<Row>) => unknown
    /** Adds the fields of the package to a new grant. */
    buildRow: (grant: NewGroupGrant<Role>) => Insert
}

/**
 * The grants to groups on one record of a package, and their changes. The result fits `GroupShareSection`:
 *
 *     const access = usePackage('widgets').collection(schema.part_access)
 *     const grants = useGroupGrants({
 *         collection: access,
 *         roles: ROLES,
 *         queryKey: [partId],
 *         isForResource: grant => eq(grant.part, partId),
 *         buildRow: grant => ({ ...grant, part: partId }),
 *     })
 *     return <GroupShareSection {...grants} roles={ROLES} canManage={canManage} />
 *
 * Each change that fails shows a message. A load that failed gives `isError`.
 */
export function useGroupGrants<
    Role extends string,
    Row extends GroupGrantRow<Role>,
    Schema extends StandardSchema<unknown>,
    Insert extends object,
>({
    collection,
    queryKey,
    isForResource,
    buildRow,
}: UseGroupGrantsOptions<Role, Row, Schema, Insert>) {
    // TypeScript cannot see the fields of a row of the generic `Row` in a query
    const rows = collection as unknown as Collection<GroupGrantRow<Role>, string>
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['group-grants', collection.id, ...queryKey],
        query: q =>
            q
                .from({ grant: rows })
                .where(({ grant }) => isNull(grant.user))
                .where(({ grant }) => isForResource(grant as unknown as Ref<Row>)),
    })
    const grants: GroupGrant<Role>[] = (data ?? []).flatMap(({ id, group_id, role }) =>
        group_id === null ? [] : [{ grantId: id, groupId: group_id, role }]
    )

    const add = useMutation({
        mutationFn: function* ({ groupId, role }: { groupId: string; role: Role }) {
            yield collection.insert(buildRow({ id: newId(), user: null, group_id: groupId, role }))
        },
        onError: showRefusal('groups.grant.add', TEXTS.add),
    })
    const changeRole = useMutation({
        mutationFn: function* ({ grantId, role }: { grantId: string; role: Role }) {
            yield rows.update(grantId, draft => {
                Object.assign(draft, { role })
            })
        },
        onError: showRefusal('groups.grant.role', TEXTS.changeRole),
    })
    const remove = useMutation({
        mutationFn: async (grantId: string) => {
            if (rows.has(grantId)) await saved(rows.delete(grantId), isGone)
        },
        onError: showRefusal('groups.grant.remove', TEXTS.remove),
    })

    return {
        grants,
        isReady,
        /** The load failed: `grants` is then no answer to who has access. */
        isError: isLoadingError || isCrashed,
        onAdd: (groupId: string, role: Role) => add.mutate({ groupId, role }),
        onRoleChange: (grantId: string, role: Role) => changeRole.mutate({ grantId, role }),
        onRemove: (grantId: string) => remove.mutate(grantId),
        isPending: add.isPending || changeRole.isPending || remove.isPending,
    }
}
