import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'

export const memberLabel = (count: number) => (count === 1 ? '1 member' : `${count} members`)

/** The name of a group and the number of its members. A group that is gone, or that a guest asks for, has the name ''. */
export function useGroupSummary(groupId: string) {
    const groups = useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
    const groupMembers = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const {
        data: group,
        isReady,
        isLoadingError,
        isCrashed,
    } = useLiveQuery({
        queryKey: ['group-summary', groupId],
        query: q =>
            q
                .from({ group: groups })
                .where(({ group }) => eq(group.id, groupId))
                .select(({ group }) => ({
                    name: group.name,
                    description: group.description,
                    members: materialize(
                        q
                            .from({ member: groupMembers })
                            .where(({ member }) => eq(member.group_id, group.id))
                            .select(({ member }) => ({ id: member.id }))
                    ),
                }))
                .findOne(),
    })
    return {
        name: group?.name ?? '',
        description: group?.description ?? '',
        memberCount: group?.members.length ?? 0,
        isReady,
        isError: isLoadingError || isCrashed,
    }
}
