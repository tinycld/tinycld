import { newId } from '@ferrobase/client'
import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import type { GroupValues } from '@tinycld/core/client/internal/components/settings/groups/group-schema'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    explained,
    hasCode,
    isGone,
    saved,
    showRefusal,
    textOfUse,
} from '@tinycld/core/client/internal/lib/refusals'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'

const useUserGroups = () => useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
const useMemberships = () => useFerrobaseCollection({ collection: ferrobaseSchema.group_members })

/** Each group, by name. `useMemberCount` gives the number of its members, and `useGroupMembers` gives them. */
export function useGroups() {
    const groups = useUserGroups()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['settings-groups'],
        query: q => q.from({ group: groups }).orderBy(({ group }) => group.name),
    })
    return { groups: data ?? [], isReady, isError: isLoadingError || isCrashed }
}

export type Group = ReturnType<typeof useGroups>['groups'][number]

/**
 * The members of one group. The person comes from `users`, which also has who is disabled. The server refuses a group
 * of more than 10,000 members: `isError` is then true.
 */
export function useGroupMembers(groupId: string) {
    const memberships = useMemberships()
    const users = useUsers()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['group-members', groupId],
        query: q =>
            q
                .from({ membership: memberships })
                .where(({ membership }) => eq(membership.group_id, groupId))
                .select(({ membership }) => ({
                    id: membership.id,
                    userId: membership.user,
                    user: materialize(
                        q
                            .from({ user: users })
                            .where(({ user }) => eq(user.id, membership.user))
                            .findOne()
                    ),
                })),
    })
    return { members: data ?? [], isReady, isError: isLoadingError || isCrashed }
}

export type GroupMember = ReturnType<typeof useGroupMembers>['members'][number]

/** The groups of one person, by name. */
export function useGroupsOfMember(userId: string) {
    const memberships = useMemberships()
    const groups = useUserGroups()
    const { data } = useLiveQuery({
        queryKey: ['groups-of-member', userId],
        query: q =>
            q
                .from({ membership: memberships })
                .where(({ membership }) => eq(membership.user, userId))
                .select(({ membership }) => ({
                    group: materialize(
                        q
                            .from({ group: groups })
                            .where(({ group }) => eq(group.id, membership.group_id))
                            .findOne()
                    ),
                })),
    })
    return (data ?? [])
        .flatMap(({ group }) => (group ? [{ id: group.id, name: group.name }] : []))
        .sort((a, b) => a.name.localeCompare(b.name))
}

// The name is the only unique field, and the error names it
const NAME_IN_USE = 'Another group has this name'

const CREATE_TEXTS = { rule_denied: 'You cannot make a group.', conflict: NAME_IN_USE }
const UPDATE_TEXTS = { rule_denied: 'You cannot change this group.', conflict: NAME_IN_USE }
const GONE_TEXTS = { not_found: 'This group does not exist now.' }

export interface GroupSave {
    values: GroupValues
    /** A save of a group that exists writes only these, so it keeps what another manager changed. */
    changed: ReadonlySet<keyof GroupValues>
}

/**
 * Changes the group `groupId`, or makes `record`, which comes from `useNewRecordId`. It gives the id. `form` gets the
 * errors.
 */
export function useSaveGroup(
    groupId: string | undefined,
    record: NewRecord,
    form: FormErrorHandler<GroupValues>
) {
    const groups = useUserGroups()
    const operation = groupId === undefined ? 'groups.create' : 'groups.update'
    const texts = groupId === undefined ? CREATE_TEXTS : UPDATE_TEXTS
    return useMutation({
        mutationFn: async ({ values, changed }: GroupSave) => {
            const { name } = values
            const description = values.description || null
            if (groupId !== undefined) {
                const update = groups.update(groupId, draft => {
                    if (changed.has('name')) draft.name = name
                    if (changed.has('description')) draft.description = description
                })
                await saved(update, () => false)
                return groupId
            }
            // The record has another id after the save
            const { id } = record.store.getState()
            await saveNewRecord(groups, record, {
                insert: () => groups.insert({ id, name, description }),
                change: () =>
                    groups.update(id, draft => {
                        draft.name = name
                        draft.description = description
                    }),
            })
            return id
        },
        onError: error => {
            // The form goes away with the group, so the message must be outside it
            if (isGone(error)) showRefusal(operation, GONE_TEXTS)(error)
            else handleMutationErrorsWithForm({ ...form, operation })(explained(error, texts))
        },
    })
}

const MEMBER_DENIED = 'You cannot change the members of a group.'

/** Each failure shows a message, so a caller needs no `onError`. */
export function useGroupMutations() {
    const groups = useUserGroups()
    const memberships = useMemberships()

    const addMember = useMutation({
        mutationFn: ({ groupId, userId }: { groupId: string; userId: string }) =>
            saved(
                memberships.insert({ id: newId(), group_id: groupId, user: userId }),
                // Another manager put the person in the group
                hasCode('conflict')
            ),
        onError: showRefusal('groups.member.add', {
            rule_denied: MEMBER_DENIED,
            invalid_row: 'The group or the person does not exist now.',
        }),
    })

    const removeMember = useMutation({
        mutationFn: async (membershipId: string) => {
            if (memberships.has(membershipId)) await saved(memberships.delete(membershipId), isGone)
        },
        onError: showRefusal('groups.member.remove', { rule_denied: MEMBER_DENIED }),
    })

    const deleteGroup = useMutation({
        mutationFn: async (groupId: string) => {
            if (groups.has(groupId)) await saved(groups.delete(groupId), isGone)
        },
        onError: error => {
            const operation = 'groups.delete'
            const inUse = textOfUse(error)
            if (inUse === null) {
                showRefusal(operation, { rule_denied: 'You cannot delete this group.' })(error)
            } else {
                showErrorNotice({ title: 'This group is in use', body: inUse, operation })
            }
        },
    })

    return { addMember, removeMember, deleteGroup }
}
