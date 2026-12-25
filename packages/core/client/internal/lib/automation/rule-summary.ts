// What the list says about a rule. Pure functions.

import { actionsOf, type Rule } from '@tinycld/core/client/internal/lib/automation/draft'
import type { PackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'

type Parts = Pick<Rule, 'trigger_ref' | 'conditions' | 'actions'>

function countConditions(stored: unknown): number {
    const groups = (stored as { groups?: { conditions?: unknown[] }[] } | null)?.groups
    if (!Array.isArray(groups)) return 0
    return groups.reduce((sum, group) => sum + (group.conditions?.length ?? 0), 0)
}

type References = Pick<Rule, 'trigger_ref' | 'actions'>

const refsOf = ({ trigger_ref, actions }: References): string[] => [
    trigger_ref,
    ...actionsOf(actions).map(({ ref }) => ref),
]

/** The name of a package that the rule needs and the server does not have, or null. */
export function needsPackage(
    rule: References,
    { triggers, actions }: CatalogResponse
): string | null {
    const known = new Set([...triggers, ...actions].map(({ ref }) => ref))
    const missing = refsOf(rule).find(ref => !known.has(ref))
    return missing === undefined ? null : parseRefSafe(missing).pkg || null
}

// `open` has no text, and `loading` has none because the app does not know then if the package is closed
const CLOSED: Record<Exclude<PackageGate, 'open' | 'loading'>, string> = {
    hidden: 'An app of this rule is turned off.',
    denied: 'You do not have access to an app of this rule.',
    terms: 'The terms of an app of this rule are not accepted.',
}

function closedCause(gates: ReadonlySet<PackageGate>): string | null {
    const causes = Object.entries(CLOSED).filter(([gate]) => gates.has(gate as PackageGate))
    return causes.length === 0 ? null : causes.map(([, text]) => text).join(' ')
}

/**
 * What the list says about a rule that uses a closed package, or null. It does not say that the rule runs: the server also
 * refuses a rule because of its person. A rule that is off, or that needs a package that the server does not have, gets no
 * text, because something else stops it or a part of it.
 */
export function closedAppText(
    rule: References & Pick<Rule, 'enabled'>,
    catalog: CatalogResponse,
    gateOf: (name: string) => PackageGate
): string | null {
    if (!rule.enabled || needsPackage(rule, catalog) !== null) return null
    const cause = closedCause(new Set(refsOf(rule).map(ref => gateOf(parseRefSafe(ref).pkg))))
    return cause === null ? null : `${cause} This does not stop the rule.`
}

interface RuleOwner {
    name: string | null
    deleted: boolean | null
    /** The two are absent for a reader who is no owner or admin of the organization. */
    disabled?: boolean | null
    role?: string | null
}

/** Why the server refuses each run for this person, or null. As `ruleActor` of the server. */
function refusalOf({ deleted, disabled, role }: RuleOwner): string | null {
    if (deleted) return 'deleted'
    if (disabled) return 'disabled'
    const isKnown = role !== undefined && role !== null
    return isKnown && role !== 'owner' && role !== 'admin' ? 'no longer an admin' : null
}

/** Whose rights a rule of the organization uses. Null for a personal rule, and while the person is not known. */
export function runsAsText(
    { scope }: Pick<Rule, 'scope'>,
    owner: RuleOwner | undefined
): string | null {
    if (scope !== 'org' || owner === undefined) return null
    const text = `Runs as ${owner.name || 'a person with no name'}`
    const refusal = refusalOf(owner)
    return refusal === null ? text : `${text} (${refusal})`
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
