import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useMemberCount } from '@tinycld/core/client/internal/lib/groups/use-member-count'

/** The text is empty for a count that is not known. */
export function memberLabel(count: number | undefined): string {
    if (count === undefined) return ''
    return count === 1 ? '1 member' : `${count} members`
}

/**
 * The name of a group and the number of its members. A group that is gone, or that a guest asks for, has the name ''.
 * `isReady` and `isError` are of the name. `memberCount` has its own load, and is undefined until then. It stays
 * undefined when the server cannot count.
 */
export function useGroupSummary(groupId: string) {
    const groups = useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
    const memberCount = useMemberCount(groupId)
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
                .findOne(),
    })
    return {
        name: group?.name ?? '',
        description: group?.description ?? '',
        memberCount,
        isReady,
        isError: isLoadingError || isCrashed,
    }
}
