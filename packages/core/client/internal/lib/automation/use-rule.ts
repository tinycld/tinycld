import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'

/**
 * One rule, live. Not `useRecord`, which does not tell a query that failed from a rule that is gone. With no id, there is
 * no query and no rule.
 */
export function useRule(id: string | undefined) {
    const rules = usePackage('core').collection(schema.rules)
    const { data, isLoading, isLoadingError, isCrashed, collection } = useLiveQuery({
        queryKey: ['rule', id ?? ''],
        query: q =>
            id
                ? q
                      .from({ rule: rules })
                      .where(({ rule }) => eq(rule.id, id))
                      .findOne()
                : null,
    })
    return {
        rule: id ? data : undefined,
        isLoading: id !== undefined && isLoading,
        isError: id !== undefined && (isLoadingError || isCrashed),
        retry: () => {
            reloadQuery(rules, collection).catch(error => logFailure('automation.rule', error))
        },
    }
}
