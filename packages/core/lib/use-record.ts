import type { FerrobaseCollection, FerrobaseRow } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { type Collection, eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'

/**
 * One record by its id, live. `collection.get(id)` in a component reads one time: the component does not render again
 * when the row changes, and the row can leave the store. This hook holds the row while the component is mounted.
 *
 * With an empty id there is no query, `record` is undefined and `isLoading` is false.
 *
 *     const users = useFerrobaseCollection({ collection: ferrobaseSchema.users })
 *     const { record: author } = useRecord(users, comment.author)
 */
export function useRecord<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string | null | undefined
): { record: FerrobaseRow<C> | undefined; isLoading: boolean } {
    // TypeScript cannot see the fields of a row of the generic `C`, but each row has an id
    const rows = collection as unknown as Collection<{ id: string }, string>
    const { data, isLoading } = useLiveQuery({
        queryKey: ['record', collection.id, id ?? ''],
        query: q =>
            id
                ? q
                      .from({ r: rows })
                      .where(({ r }) => eq(r.id, id))
                      .findOne()
                : null,
    })
    return {
        record: id ? (data as FerrobaseRow<C> | undefined) : undefined,
        isLoading: id ? isLoading : false,
    }
}
