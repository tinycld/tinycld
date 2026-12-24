import type { HelpModule } from 'ferrobase:packages'
import { type UseQueryResult, useQueries } from '@tanstack/react-query'
import { searchTopics, topicsOf } from '@tinycld/core/client/internal/lib/help/topics'
import { topicModuleQuery } from '@tinycld/core/client/internal/lib/help/use-help-body'
import { useHelpGroups } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { useMemo } from 'react'

interface HelpSearch {
    readonly topics: readonly HelpTopic[]
    /** True while a body loads that can still add a topic. */
    readonly isLoading: boolean
    /** True when a body did not load. The search then does not know its words. */
    readonly isIncomplete: boolean
}

// Outside the hook, and a list in place of a map: React Query then keeps the same result until a body arrives
const bodiesOf = (results: UseQueryResult<HelpModule>[]) => ({
    bodies: results.map(({ data }) => data?.default ?? null),
    // Not `isLoading` of a result: React Query gives that one a render after the query becomes active
    isMissing: results.some(({ isPending }) => isPending),
    isIncomplete: results.some(({ isError }) => isError),
})

/**
 * The topics for `query`, the best first, or all topics for an empty one. The bodies load while the search is active. Until
 * one is there, or when it does not load, its topic is found by its title, its tags and its summary.
 */
export function useHelpSearch(query: string, { isActive }: { isActive: boolean }): HelpSearch {
    const groups = useHelpGroups()
    const topics = useMemo(() => topicsOf(groups), [groups])
    const { bodies, isMissing, isIncomplete } = useQueries({
        queries: topics.map(topic => ({ ...topicModuleQuery(topic), enabled: isActive })),
        combine: bodiesOf,
    })
    const found = useMemo(() => {
        const loaded = topics.flatMap(({ id }, index) => {
            const body = bodies[index]
            return typeof body === 'string' ? [[id, body] as const] : []
        })
        return searchTopics(groups, query, new Map(loaded))
    }, [groups, topics, bodies, query])
    return { topics: found, isLoading: isActive && isMissing, isIncomplete }
}
