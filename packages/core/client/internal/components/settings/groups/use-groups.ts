import { type Connection, newId } from '@ferrobase/client'
import { useFerrobase, useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import type { GroupValues } from '@tinycld/core/client/internal/components/settings/groups/group-schema'
import {
    explained,
    hasCode,
    isGone,
    saved,
    showRefusal,
    textOfUse,
} from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { isSessionEnd, isUnreached, logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { z } from '@tinycld/core/client/ui/form'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'

const useUserGroups = () => useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
const useMemberships = () => useFerrobaseCollection({ collection: ferrobaseSchema.group_members })

/** Each group, by name. `useMemberCount` gives the number of its members, and `useGroupMembers` gives them. */
export function useGroups() {
    const groups = useUserGroups()
    const { data, isReady, isLoadingError, isCrashed, collection } = useLiveQuery({
        queryKey: ['settings-groups'],
        query: q => q.from({ group: groups }).orderBy(({ group }) => group.name),
    })
    const retry = () => {
        reloadQuery(groups, collection).catch(error => logFailure('core.groups', error))
    }
    return { groups: data ?? [], isReady, isError: isLoadingError || isCrashed, retry }
}

export type Group = ReturnType<typeof useGroups>['groups'][number]

/**
 * The members of one group. The person comes from `users`, which also has who is disabled. The server refuses a group
 * of more than 10,000 members: `isError` is then true.
 */
export function useGroupMembers(groupId: string) {
    const memberships = useMemberships()
    const users = useUsers()
    const { data, isReady, isLoadingError, isCrashed, collection } = useLiveQuery({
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
    const retry = () => {
        reloadQuery(memberships, collection).catch(error => logFailure('core.groups', error))
    }
    return { members: data ?? [], isReady, isError: isLoadingError || isCrashed, retry }
}

export type GroupMember = ReturnType<typeof useGroupMembers>['members'][number]

/** The groups of one person, by name. */
export function useGroupsOfMember(userId: string) {
    const memberships = useMemberships()
    const groups = useUserGroups()
    const { data, isLoadingError, isCrashed, collection } = useLiveQuery({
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
    const retry = () => {
        reloadQuery(memberships, collection).catch(error => logFailure('core.groups', error))
    }
    const found = (data ?? [])
        .flatMap(({ group }) => (group ? [{ id: group.id, name: group.name }] : []))
        .sort((a, b) => a.name.localeCompare(b.name))
    /** With `isError`, `groups` can be empty or old. */
    return { groups: found, isError: isLoadingError || isCrashed, retry }
}

// The name is the only unique field, and the error names it
const NAME_IN_USE = 'Another group has this name'

const CREATE_TEXTS = {
    rule_denied: 'You cannot make a group.',
    conflict: NAME_IN_USE,
    // A save with a lost answer made the group, and another person deleted it
    not_found: 'Another person deleted this group. Save again to make it.',
}
const UPDATE_TEXTS = { rule_denied: 'You cannot change this group.', conflict: NAME_IN_USE }
const GONE_TEXTS = { not_found: 'This group does not exist now.' }

/** The columns of the values that `changes` has. */
const columnsOf = ({ name, description }: Partial<GroupValues>) => ({
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description: description || null }),
})

type SentGroup = Partial<GroupValues>

interface SaveOptions {
    onSuccess: (groupId: string, changes: SentGroup) => void
    onError: (error: unknown, changes: SentGroup) => void
}

/**
 * Writes the changed values of the group `groupId`, or makes `record`, which comes from `useNewRecordId`. It gives the id.
 */
export function useSaveGroup(
    groupId: string | undefined,
    record: NewRecord,
    { onSuccess, onError }: SaveOptions
) {
    const groups = useUserGroups()
    const texts = groupId === undefined ? CREATE_TEXTS : UPDATE_TEXTS
    return useMutation({
        mutationFn: async (changes: SentGroup) => {
            if (groupId !== undefined) {
                const update = groups.update(groupId, draft => {
                    Object.assign(draft, columnsOf(changes))
                })
                await saved(update, () => false)
                return groupId
            }
            // The record has another id after the save
            const { id } = record.store.getState()
            // All values, also the empty ones: a save with a lost answer can have stored a text that the user removed
            const values = { name: '', description: null, ...columnsOf(changes) }
            await saveNewRecord(groups, record, {
                values,
                insert: () => groups.insert({ id, ...values }),
                change: (_id, changed) =>
                    groups.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
            return id
        },
        onSuccess,
        onError: (error, changes) => {
            // The form goes away with the group, so the message must be outside it
            if (groupId !== undefined && isGone(error)) {
                showRefusal('groups.update', GONE_TEXTS)(error)
            } else {
                onError(explained(error, texts), changes)
            }
        },
    })
}

const MEMBER_DENIED = 'You cannot change the members of a group.'

const DELETE = 'groups.delete'

/** The error with a text for the dialog of the delete. */
function deleteFailure(error: unknown, { name }: Group): unknown {
    if (isSessionEnd(error)) return error
    if (hasCode('rule_denied')(error)) return new UserError('You cannot delete this group.')
    const inUse = textOfUse(error)
    if (inUse !== null) return new UserError(`This group is in use. ${inUse}`)
    // The user gets a text of our own, so only this line has the error
    if (!isUnreached(error)) logFailure('mutation.error', error, { operation: DELETE })
    return new UserError(
        `The delete of “${name}” did not finish. The group can have fewer members now. Choose Delete again to go on.`
    )
}

/**
 * The delete of a group, for its dialog. The server deletes a large group in parts, so the group stays in the list until
 * the end. Each `submit` goes on where the last one stopped.
 */
export function useDeleteGroup(group: Group) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    return useAuthForm({
        // The dialog has no field. The form shows a failure as a message when the user left the screen
        schema: z.object({}),
        defaultValues: {},
        operation: DELETE,
        isReusable: true,
        save: async () => {
            const call = () => connection.call('core.deleteGroup', { groupId: group.id })
            try {
                while (!(await call()).isDone);
            } catch (failure) {
                // Another manager can have deleted it
                if (!isGone(failure)) throw deleteFailure(failure, group)
            }
        },
    })
}

/** Each failure shows a message, so a caller needs no `onError`. */
export function useGroupMutations() {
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

    return { addMember, removeMember }
}
