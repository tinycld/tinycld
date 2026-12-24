import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import { typeLabel } from '@tinycld/core/client/internal/lib/audit/audit-text'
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
    const types = data?.resourceTypes ?? []
    const names = new Map(types.map(({ type, name }) => [type, name]))
    return {
        verbs: union(data?.verbs ?? [], more.verbs),
        types: union([...names.keys()], more.types),
        /** The words that the package gave for the type, or those of its address. */
        labelOfType: (type: string) => names.get(type) ?? typeLabel(type),
    }
}
