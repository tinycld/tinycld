// What the list says about a rule. Pure functions.

import { actionsOf, type Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'

type Parts = Pick<Rule, 'trigger_ref' | 'conditions' | 'actions'>

function countConditions(stored: unknown): number {
    const groups = (stored as { groups?: { conditions?: unknown[] }[] } | null)?.groups
    if (!Array.isArray(groups)) return 0
    return groups.reduce((sum, group) => sum + (group.conditions?.length ?? 0), 0)
}

/** The name of a package that the rule needs and the server does not have, or null. */
export function needsPackage(rule: Parts, { triggers, actions }: CatalogResponse): string | null {
    const known = new Set([...triggers, ...actions].map(({ ref }) => ref))
    const refs = [rule.trigger_ref, ...actionsOf(rule.actions).map(({ ref }) => ref)]
    const missing = refs.find(ref => !known.has(ref))
    return missing === undefined ? null : parseRefSafe(missing).pkg || null
}

/** Such as "A message arrives · 2 conditions · Move to folder, Apply label". */
export function ruleSummary(rule: Parts, { triggers, actions }: CatalogResponse): string {
    const labels = new Map([...triggers, ...actions].map(({ ref, label }) => [ref, label]))
    const labelOf = (ref: string) => labels.get(ref) ?? ref
    const count = countConditions(rule.conditions)
    const parts = [
        labelOf(rule.trigger_ref),
        count > 0 && `${count} condition${count === 1 ? '' : 's'}`,
        actionsOf(rule.actions)
            .map(({ ref }) => labelOf(ref))
            .join(', '),
    ]
    return parts.filter(Boolean).join(' · ')
}
