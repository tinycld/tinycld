import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'

/**
 * The verbs and the types that the log had when the screen opened. A filter whose value is not in the list still works,
 * so a failure only makes the lists shorter: `more` has the values that the screen knows itself.
 */
export function useAuditFacets(more: { verbs: string[]; types: string[] }) {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const { data } = useQuery({
        queryKey: ['core', 'audit-facets'],
        queryFn: () => connection.call('core.auditFacets', null),
        // The next visit asks again: a new package writes new verbs
        staleTime: 0,
    })
    const union = (...lists: string[][]) => [...new Set(lists.flat())]
    return {
        verbs: union(data?.verbs ?? [], more.verbs),
        types: union(data?.resourceTypes ?? [], more.types),
    }
}
