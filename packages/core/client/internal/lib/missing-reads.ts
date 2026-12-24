import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useEffect } from 'react'

/**
 * The reads of one kind that have no answer. Each use of a hook has a live query of its own, and the button "Try again" is
 * in one of them. So the button reads all of them again, and not only the one of its own hook.
 */
export type MissingReads = Set<() => Promise<void>>

type Source = Parameters<typeof reloadQuery>[0]
type Query = Parameters<typeof reloadQuery>[1]

interface Read {
    /** The collection that the query reads. Undefined when nothing is read. */
    source: Source | undefined
    query: Query
    isReady: boolean
}

/** Keeps the read of this hook in `reads` until it has its answer. */
export function useMissingRead(reads: MissingReads, { source, query, isReady }: Read): void {
    useEffect(() => {
        if (source === undefined || isReady) return
        const read = () => reloadQuery(source, query)
        reads.add(read)
        return () => {
            reads.delete(read)
        }
    }, [reads, source, query, isReady])
}

/** Reads again each one that has no answer. */
export async function readMissing(reads: MissingReads): Promise<void> {
    await Promise.all([...reads].map(read => read()))
}
