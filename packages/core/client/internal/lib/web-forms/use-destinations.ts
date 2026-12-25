// The destinations of a web form: the rules of the organization that run for each of its submissions.
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import type { Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { FORM_SUBMITTED_TRIGGER } from '@tinycld/core/client/lib/automation/form-trigger'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'
import { useMemo } from 'react'

const formOf = (rule: Rule) => (rule.trigger_config as { form?: unknown } | null)?.form

const inOrder = (a: Rule, b: Rule) =>
    (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1)

/** `all` is each rule of the organization: a new order of the destinations keeps the places of the other rules. */
export function useDestinations(formId: string) {
    const rules = usePackage('core').collection(schema.rules)
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['form-destinations'],
        query: q => q.from({ rule: rules }).where(({ rule }) => eq(rule.scope, 'org')),
    })
    const all = useMemo(() => [...(data ?? [])].sort(inOrder), [data])
    const shown = useMemo(
        () =>
            all.filter(
                rule => rule.trigger_ref === FORM_SUBMITTED_TRIGGER && formOf(rule) === formId
            ),
        [all, formId]
    )
    return {
        all,
        shown,
        isReady,
        isError: isLoadingError || isCrashed,
        retry: () => {
            reloadQuery(rules, query).catch(error => logFailure('forms.destinations', error))
        },
    }
}
