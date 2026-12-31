import { inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useUsers } from '@tinycld/core/client/lib/use-users'

/** The ids of the value of a person field or cell: one id, a list of ids, or no value. */
export const personIdsOf = (value: unknown): string[] =>
    [value].flat().filter((id): id is string => typeof id === 'string' && id !== '')

/**
 * The names of chosen persons, from `users`: a person who is disabled or deleted keeps the name, and a guest can read
 * it. The list of a picker is not enough, because it has no person who left. An id is never shown.
 */
export function usePersonNames(ids: readonly string[]) {
    const users = useUsers()
    const wanted = [...new Set(ids)].sort()
    const { data, isLoading } = useLiveQuery({
        queryKey: ['person-names', ...wanted],
        query: q =>
            wanted.length > 0
                ? q.from({ person: users }).where(({ person }) => inArray(person.id, wanted))
                : null,
    })
    return (id: string): string => {
        const person = data?.find(row => row.id === id)
        // A guest gets no email, so the key can be absent
        if (person) return memberName({ name: person.name, email: person.email ?? null })
        return isLoading ? '…' : 'Unknown person'
    }
}
