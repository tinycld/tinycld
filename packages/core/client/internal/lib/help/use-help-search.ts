import type { HelpModule } from 'ferrobase:packages'
import { type UseQueryResult, useQueries } from '@tanstack/react-query'
import { searchTopics, topicsOf } from '@tinycld/core/client/internal/lib/help/topics'
import { topicModuleQuery } from '@tinycld/core/client/internal/lib/help/use-help-body'
import { useHelpGroups } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { useMemo } from 'react'

// Outside the hook, and a list in place of a map: React Query then keeps the same result until a body arrives
const bodiesOf = (results: UseQueryResult<HelpModule>[]) =>
    results.map(({ data }) => data?.default ?? null)

/**
 * The topics for `query`, the best first, or all topics for an empty one. The bodies load when the search opens. Until
 * one is there, or when it does not load, its topic is found by its title, its tags and its summary.
 */
export function useHelpSearch(query: string): readonly HelpTopic[] {
    const groups = useHelpGroups()
    const isOpen = useHelpSearchStore(state => state.isOpen)
    const topics = useMemo(() => topicsOf(groups), [groups])
    const bodies = useQueries({
        queries: topics.map(topic => ({ ...topicModuleQuery(topic), enabled: isOpen })),
        combine: bodiesOf,
    })
    return useMemo(() => {
        const loaded = topics.flatMap(({ id }, index) => {
            const body = bodies[index]
            return typeof body === 'string' ? [[id, body] as const] : []
        })
        return searchTopics(groups, query, new Map(loaded))
    }, [groups, topics, bodies, query])
}
